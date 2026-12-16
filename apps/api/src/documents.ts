import {randomUUID} from 'node:crypto';
import {Sql,one,Row} from './db.js';
import {User,caseAccess,economic,audit,version,internal} from './policy.js';
import {requireThat,missing,unavailable} from './errors.js';
import {pagination} from './paging.js';
import {Storage,rangeFor} from './storage.js';
import {enqueue} from './jobs.js';
import {createHash} from 'node:crypto';
import {inspectFile} from './filecheck.js';
import {AZURE_ENGINE,AZURE_ENGINE_VERSION,azureConfigured,azurePoll,azureSubmit} from './azure-ocr.js';
const docView=(d:Row)=>({id:d.id,caseId:d.case_id,title:d.title,classification:d.classification,status:d.status,currentVersionId:d.current_version_id||undefined,version:d.version,
  ...(d.v_mime?{mime:d.v_mime,sizeBytes:Number(d.v_size),sequence:d.v_sequence,updatedAt:d.v_created_at,authorId:d.v_author,reviewStatus:d.v_review}:{}),...(d.ocr_id?{ocrJobId:d.ocr_id,ocrStatus:d.ocr_status}:{})});
const versionView=(v:Row)=>({id:v.id,documentId:v.document_id,sequence:v.sequence,authorId:v.author_id,createdAt:v.created_at,sha256:v.sha256,mime:v.mime,sizeBytes:Number(v.size_bytes),reviewStatus:v.review_status});
const uploadView=(r:Row)=>({id:r.id,caseId:r.case_id,status:r.status,sha256:r.sha256||undefined,previewAvailable:!!r.preview_key,reason:r.error_code||undefined,version:r.version});
const publicationView=(r:Row,audience:string[])=>({id:r.id,revisionId:r.activity_revision_id||undefined,documentVersionId:r.document_version_id||undefined,audienceUserIds:audience,publishedAt:r.published_at,revokedAt:r.revoked_at||undefined,version:r.version});
export class Documents {
 constructor(private storage:Storage){}
 async document(sql:Sql,u:User,id:string,action='read',includeRemoved=false,lock=false){
  const d=await one(sql,`SELECT * FROM documents WHERE id=$1 AND firm_id=$2${lock?' FOR UPDATE':''}`,[id,u.firm_id]);if(!d)throw missing();const c=await caseAccess(sql,u,d.case_id,action);if(d.classification==='financial'){if(!['manager','superadmin'].includes(u.role))throw missing();await economic(sql,u,c);}if(!includeRemoved&&d.status!=='available')throw missing();return {d,c};
 }
 async sourceVersion(sql:Sql,u:User,id:string,action='read',lock=false){const v=await one(sql,`SELECT * FROM document_versions WHERE id=$1 AND firm_id=$2${lock?' FOR UPDATE':''}`,[id,u.firm_id]);if(!v)throw missing();const {d,c}=await this.document(sql,u,v.document_id,action);return {v,d,c};}
 /** Azure: una lectura por versión (no se cobra dos veces); el enlace temporal vence en 15 minutos. */
 private async startAzureOCR(sql:Sql,u:User,input:{v:Row;d:Row}){
  const existing=await one(sql,"SELECT * FROM ocr_jobs WHERE source_version_id=$1 AND firm_id=$2 AND status<>'failed' ORDER BY revision DESC,id LIMIT 1",[input.v.id,u.firm_id]);if(existing)return existing;
  const url=this.storage.signedReadUrl?await this.storage.signedReadUrl(input.v.object_key,900):undefined;
  const operation=await azureSubmit(url?{url}:{bytes:await this.storage.read(input.v.object_key)});
  const oid=randomUUID();
  await sql.query("INSERT INTO ocr_jobs(id,firm_id,source_version_id,requested_by,status,engine,engine_version) VALUES($1,$2,$3,$4,'processing',$5,$6)",[oid,u.firm_id,input.v.id,u.id,AZURE_ENGINE,AZURE_ENGINE_VERSION]);
  // La operación externa se guarda como trabajo «external»: el trabajador no lo toma; lo avanza cada consulta del estado.
  await sql.query("INSERT INTO jobs(id,firm_id,requested_by,case_id,kind,resource_id,status,data) VALUES($1,$2,$3,$4,'ocr_azure',$5,'external',$6)",[randomUUID(),u.firm_id,u.id,input.d.case_id,oid,JSON.stringify({operation,engine:AZURE_ENGINE})]);
  await audit(sql,u,oid,'createOCRJob',input.d.case_id);
  return one(sql,'SELECT * FROM ocr_jobs WHERE id=$1',[oid]);
 }
 private async advanceAzureOCR(sql:Sql,u:User,job:Row,caseId:string){
  const o=await one(sql,'SELECT * FROM ocr_jobs WHERE id=$1 AND firm_id=$2 FOR UPDATE',[job.id,u.firm_id]);if(!o||o.status!=='processing')return o||job;
  const ext=await one(sql,"SELECT * FROM jobs WHERE kind='ocr_azure' AND resource_id=$1 AND firm_id=$2 ORDER BY created_at DESC LIMIT 1",[o.id,u.firm_id]);
  const fail=async(code:string)=>{await sql.query("UPDATE ocr_jobs SET status='failed',error_code=$1,revision=revision+1 WHERE id=$2 AND firm_id=$3",[code,o.id,u.firm_id]);if(ext)await sql.query("UPDATE jobs SET status='failed',error_code=$1 WHERE id=$2",[code,ext.id]);await audit(sql,u,o.id,'failOCRJob',caseId,code);return one(sql,'SELECT * FROM ocr_jobs WHERE id=$1',[o.id]);};
  if(!ext?.data?.operation)return fail('OCR_OPERATION_MISSING');
  let r;try{r=await azurePoll(ext.data.operation);}catch(e:any){if(e?.code==='OCR_RESULT_EMPTY'||e?.code==='OCR_TOO_MANY_PAGES'||e?.code==='OCR_RESULT_INVALID')return fail(e.code);throw e;}
  if(r.status==='running')return Date.now()-new Date(ext.created_at).getTime()>2*3600*1000?fail('OCR_TIMEOUT'):o;
  if(r.status==='failed')return fail(r.code);
  for(const p of r.pages)await sql.query('INSERT INTO ocr_pages(id,firm_id,job_id,page,raw_text,confidence) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(job_id,page) DO NOTHING',[randomUUID(),u.firm_id,o.id,p.page,p.text,p.confidence??null]);
  await sql.query("UPDATE ocr_jobs SET status='needs_review',revision=revision+1 WHERE id=$1 AND firm_id=$2",[o.id,u.firm_id]);await sql.query("UPDATE jobs SET status='completed' WHERE id=$1",[ext.id]);
  await audit(sql,u,o.id,'completeOCRJob',caseId,`${r.pages.length} páginas`);
  return one(sql,'SELECT * FROM ocr_jobs WHERE id=$1',[o.id]);
 }
 async handle(op:string,sql:Sql,u:User,id:string,b:Row,q:Row,range?:string):Promise<any>{
  if(op==='listDocuments'){
    internal(u);await caseAccess(sql,u,id);const p=pagination(q,u,op+id);let finances=false;try{await economic(sql,u,await caseAccess(sql,u,id));finances=['manager','superadmin'].includes(u.role);}catch{ /* do not expose financial document counts */ }
    return p.page((await sql.query(`SELECT d.*,v.mime v_mime,v.size_bytes v_size,v.sequence v_sequence,v.created_at v_created_at,v.author_id v_author,v.review_status v_review,o.id ocr_id,o.status ocr_status FROM documents d LEFT JOIN document_versions v ON v.id=d.current_version_id AND v.firm_id=d.firm_id LEFT JOIN LATERAL (SELECT id,status FROM ocr_jobs WHERE source_version_id=d.current_version_id AND firm_id=d.firm_id ORDER BY (status='failed'),revision DESC,id LIMIT 1) o ON true WHERE d.case_id=$1 AND d.firm_id=$2 AND d.status='available'${finances?'':" AND d.classification='operational'"} ORDER BY coalesce(v.created_at,'epoch') DESC,d.id LIMIT $3 OFFSET $4`,[id,u.firm_id,p.limit+1,p.offset])).rows.map(docView));
  }
  if(op==='listVersions'){internal(u);await this.document(sql,u,id);const p=pagination(q,u,op+id);return p.page((await sql.query('SELECT * FROM document_versions WHERE document_id=$1 AND firm_id=$2 ORDER BY sequence,id LIMIT $3 OFFSET $4',[id,u.firm_id,p.limit+1,p.offset])).rows.map(versionView));}
  if(op==='createUpload'||op==='uploadVersion'){
    internal(u);const existing=op==='uploadVersion'?(await this.document(sql,u,id,'upload',false,true)).d:null;const caseId=existing?.case_id||id;const c=await caseAccess(sql,u,caseId,'upload');if(b.classification==='financial')await economic(sql,u,c);if(existing)requireThat(existing.classification===b.classification,422,'CLASSIFICATION_IMMUTABLE','La clasificación no puede cambiar.');
    const allowed:Row={'application/pdf':{ext:'pdf',max:50},'image/jpeg':{ext:'jpg',max:25},'image/png':{ext:'png',max:25},'application/vnd.openxmlformats-officedocument.wordprocessingml.document':{ext:'docx',max:25}};const type=allowed[b.mime];requireThat(type&&Number.isSafeInteger(b.sizeBytes)&&b.sizeBytes>0&&b.sizeBytes<=type.max*1024*1024,422,'INVALID_FILE','Tipo o tamaño no permitido: PDF hasta 50 MB; JPG, PNG y Word hasta 25 MB.');requireThat(b.classification!=='operational'||b.economicDeclaration===false,422,'CLASSIFICATION_REVIEW_REQUIRED','El contenido económico requiere clasificación económica.');
    const uid=randomUUID(),key=`${u.firm_id}/quarantine/${uid}.${type.ext}`;const form=await this.storage.uploadForm(key,b.mime,b.sizeBytes);await sql.query('INSERT INTO uploads(id,firm_id,case_id,requested_by,object_key,document_id,data) VALUES($1,$2,$3,$4,$5,$6,$7)',[uid,u.firm_id,caseId,u.id,key,existing?.id||null,JSON.stringify(b)]);await audit(sql,u,uid,op,caseId);return {...uploadView(await one(sql,'SELECT * FROM uploads WHERE id=$1',[uid])),upload:form};
  }
  if(['getUpload','completeUpload','previewUpload','confirmUpload'].includes(op)){
    internal(u);const upload=await one(sql,`SELECT * FROM uploads WHERE id=$1 AND firm_id=$2${op==='confirmUpload'||op==='completeUpload'?' FOR UPDATE':''}`,[id,u.firm_id]);if(!upload)throw missing();const c=await caseAccess(sql,u,upload.case_id,op==='getUpload'||op==='previewUpload'?'read':'upload');if(upload.data.classification==='financial'){if(!['manager','superadmin'].includes(u.role))throw missing();await economic(sql,u,c);}
    if(op==='getUpload')return uploadView(upload);
    if(op==='completeUpload'){version(upload,b);requireThat(upload.status==='quarantine'&&new Date(upload.expires_at)>new Date(),409,'UPLOAD_EXPIRED','La carga caducó o ya fue enviada.');const head=await this.storage.head(upload.object_key);requireThat(head.size===upload.data.sizeBytes,422,'SIZE_MISMATCH','El tamaño real no coincide.');
      if(!process.env.DOCUMENT_PROCESSOR_URL){
        // Revisión básica en la API: se analiza la copia leída y solo esa copia pasa a una clave validada.
        const data=await this.storage.read(upload.object_key);requireThat(data.length===upload.data.sizeBytes,422,'SIZE_MISMATCH','El tamaño real no coincide.');const {preview}=inspectFile(data,upload.data.mime);const sha=createHash('sha256').update(data).digest('hex');
        const key=`${u.firm_id}/validated/${id}/original`;await this.storage.put(key,data,upload.data.mime);
        await sql.query("UPDATE uploads SET status='preview_ready',object_key=$1,preview_key=$2,sha256=$3,version=version+1 WHERE id=$4 AND firm_id=$5",[key,preview?key:null,sha,id,u.firm_id]);await audit(sql,u,id,op,c.id);return uploadView(await one(sql,'SELECT * FROM uploads WHERE id=$1',[id]));
      }
      await sql.query("UPDATE uploads SET status='analyzing',version=version+1 WHERE id=$1 AND firm_id=$2",[id,u.firm_id]);await enqueue(sql,u,'scan',id,c.id);await audit(sql,u,id,op,c.id);return uploadView(await one(sql,'SELECT * FROM uploads WHERE id=$1',[id]));}
    requireThat(upload.status==='preview_ready'&&upload.sha256,409,'PREVIEW_NOT_READY','Falta el análisis del archivo.');
    if(op==='previewUpload'){requireThat(upload.preview_key,409,'PREVIEW_UNAVAILABLE','Este formato no tiene vista previa.');await audit(sql,u,id,op,c.id);const same=upload.preview_key===upload.object_key;return this.binary(upload.preview_key,same?upload.data.mime:'application/pdf',same?upload.data.filename:`preview-${id}.pdf`,range);}
    version(upload,b);requireThat(b.uploadId===id&&b.sha256===upload.sha256&&b.confirmedFileAndDestination,409,'PREVIEW_MISMATCH','La vista previa, hash o destino no coincide.');let documentId=upload.document_id;
    if(!documentId){documentId=randomUUID();await sql.query('INSERT INTO documents(id,firm_id,case_id,title,classification) VALUES($1,$2,$3,$4,$5)',[documentId,u.firm_id,c.id,upload.data.title,upload.data.classification]);}
    const d=await one(sql,'SELECT * FROM documents WHERE id=$1 AND firm_id=$2 FOR UPDATE',[documentId,u.firm_id]);requireThat(d.status==='available',409,'DOCUMENT_UNAVAILABLE','El documento no está disponible.');const count=await one(sql,'SELECT coalesce(max(sequence),0)+1 sequence FROM document_versions WHERE document_id=$1 AND firm_id=$2',[documentId,u.firm_id]);const uploader=await one(sql,'SELECT role FROM users WHERE id=$1 AND firm_id=$2',[upload.requested_by,u.firm_id]);const vid=randomUUID();await sql.query('INSERT INTO document_versions(id,firm_id,document_id,sequence,author_id,object_key,preview_key,sha256,mime,size_bytes,review_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[vid,u.firm_id,documentId,count.sequence,upload.requested_by,upload.object_key,upload.preview_key,upload.sha256,upload.data.mime,upload.data.sizeBytes,uploader.role==='assistant'?'pending':'reviewed']);await sql.query('UPDATE documents SET current_version_id=$1,version=version+1 WHERE id=$2 AND firm_id=$3',[vid,documentId,u.firm_id]);await sql.query("UPDATE uploads SET status='incorporated',version=version+1 WHERE id=$1 AND firm_id=$2",[id,u.firm_id]);await audit(sql,u,documentId,op,c.id);return docView(await one(sql,'SELECT * FROM documents WHERE id=$1',[documentId]));
  }
  if(op==='reviewVersion'){
    internal(u);const {v,d}=await this.sourceVersion(sql,u,id,'publish',true);requireThat(u.role!=='assistant',403);requireThat(b.version===v.sequence,409,'VERSION_CONFLICT','Revisa la versión seleccionada.');await sql.query("UPDATE document_versions SET review_status='reviewed' WHERE id=$1 AND firm_id=$2",[id,u.firm_id]);await audit(sql,u,id,op,d.case_id,b.reason);return versionView({...v,review_status:'reviewed'});
  }
  if(op==='downloadVersion'){
    const {v,d}=await this.sourceVersion(sql,u,id,'download');if(u.role==='client'){
      const visible=await one(sql,'SELECT 1 FROM publications p JOIN publication_audiences a ON a.publication_id=p.id AND a.firm_id=p.firm_id WHERE p.document_version_id=$1 AND p.firm_id=$2 AND a.user_id=$3 AND p.revoked_at IS NULL',[id,u.firm_id,u.id]);if(!visible||d.classification!=='operational')throw missing();
    }
    const response=await this.binary(v.object_key,v.mime,d.title,range);await this.sourceVersion(sql,u,id,'download');if(u.role==='client'&&!await one(sql,'SELECT 1 FROM publications p JOIN publication_audiences a ON a.publication_id=p.id WHERE p.document_version_id=$1 AND p.firm_id=$2 AND p.revoked_at IS NULL AND a.user_id=$3',[id,u.firm_id,u.id]))throw missing();await audit(sql,u,id,op,d.case_id,undefined,undefined,undefined,d.classification==='financial');return response;
  }
  if(op==='publishDocument'||op==='publishActivity'){
    internal(u);let caseId:string,revision:string|null=null,source:string|null=null;
    if(op==='publishDocument'){const {d,v}=await this.sourceVersion(sql,u,b.documentVersionId,'publish',true);requireThat(d.id===id&&d.classification==='operational'&&v.review_status==='reviewed',422,'NOT_PUBLISHABLE','La versión no está disponible para publicar.');version(d,b);caseId=d.case_id;source=v.id;}
    else{const a=await one(sql,'SELECT * FROM activities WHERE id=$1 AND firm_id=$2 FOR UPDATE',[id,u.firm_id]);if(!a)throw missing();await caseAccess(sql,u,a.case_id,'publish');version(a,b);requireThat(await one(sql,'SELECT 1 FROM activity_revisions WHERE id=$1 AND activity_id=$2 AND firm_id=$3',[b.revisionId,id,u.firm_id]),409,'REVISION_MISMATCH','Revisión incompatible.');caseId=a.case_id;revision=b.revisionId;}
    const c=await caseAccess(sql,u,caseId,'publish');if(u.role==='lawyer')requireThat(c.responsible_id===u.id,403,'RESPONSIBLE_REQUIRED','Solo el responsable con permiso puede publicar.');
    for(const aid of b.audienceUserIds){const client=await one(sql,"SELECT u.* FROM users u JOIN client_memberships m ON m.user_id=u.id JOIN projects p ON p.client_id=m.client_id AND p.firm_id=m.firm_id WHERE u.id=$1 AND u.firm_id=$2 AND u.role='client' AND u.active AND p.id=$3",[aid,u.firm_id,c.project_id]);requireThat(client,422,'INVALID_AUDIENCE','Audiencia sin habilitación.');await caseAccess(sql,client as User,caseId);}
    const pid=randomUUID();await sql.query('INSERT INTO publications(id,firm_id,case_id,activity_revision_id,document_version_id,author_id) VALUES($1,$2,$3,$4,$5,$6)',[pid,u.firm_id,caseId,revision,source,u.id]);for(const aid of b.audienceUserIds)await sql.query('INSERT INTO publication_audiences(publication_id,user_id,firm_id) VALUES($1,$2,$3)',[pid,aid,u.firm_id]);await audit(sql,u,pid,op,caseId);return publicationView(await one(sql,'SELECT * FROM publications WHERE id=$1',[pid]),b.audienceUserIds);
  }
  if(op==='revokePublication'){internal(u);const p=await one(sql,'SELECT * FROM publications WHERE id=$1 AND firm_id=$2 FOR UPDATE',[id,u.firm_id]);if(!p)throw missing();await caseAccess(sql,u,p.case_id,'publish');version(p,b);await sql.query('UPDATE publications SET revoked_at=now(),version=version+1 WHERE id=$1 AND firm_id=$2',[id,u.firm_id]);await audit(sql,u,id,op,p.case_id,b.reason);return {ok:true};}
  if(['createDeletionRequest','executeDeletion','restoreDocument'].includes(op)){
    internal(u);
    if(op==='createDeletionRequest'){const {d}=await this.document(sql,u,id,'read');version(d,b);const rid=randomUUID();await sql.query('INSERT INTO deletion_requests(id,firm_id,document_id,requested_by,reason) VALUES($1,$2,$3,$4,$5)',[rid,u.firm_id,id,u.id,b.reason]);await audit(sql,u,rid,op,d.case_id,b.reason);return {id:rid,documentId:id,status:'requested',reason:b.reason,version:1};}
    requireThat(u.role==='superadmin',403,'SUPERADMIN_REQUIRED','Solo superadministración autorizada puede ejecutar.');const request=op==='executeDeletion'?await one(sql,'SELECT * FROM deletion_requests WHERE id=$1 AND firm_id=$2 FOR UPDATE',[id,u.firm_id]):null;if(op==='executeDeletion'&&!request)throw missing();const {d}=await this.document(sql,u,request?.document_id||id,'delete_document',true,true);if(request)version(request,b);else version(d,b);
    const versions=(await sql.query('SELECT id FROM document_versions WHERE document_id=$1 AND firm_id=$2',[d.id,u.firm_id])).rows;requireThat(versions.length===b.affectedVersionIds.length&&versions.every(v=>b.affectedVersionIds.includes(v.id)),409,'VERSIONS_CHANGED','Revisa todas las versiones afectadas.');const status=op==='executeDeletion'?'removed':'available';await sql.query('UPDATE documents SET status=$1,version=version+1 WHERE id=$2 AND firm_id=$3',[status,d.id,u.firm_id]);await sql.query('UPDATE publications SET revoked_at=now(),version=version+1 WHERE document_version_id IN(SELECT id FROM document_versions WHERE document_id=$1 AND firm_id=$2) AND revoked_at IS NULL',[d.id,u.firm_id]);await audit(sql,u,d.id,op,d.case_id,b.reason);if(request){await sql.query("UPDATE deletion_requests SET status='removed',version=version+1 WHERE id=$1 AND firm_id=$2",[request.id,u.firm_id]);return {id:request.id,documentId:d.id,status:'removed',reason:b.reason,version:request.version+1};}return docView({...d,status,version:d.version+1});
  }
  if(['createOCRJob','getOCRJob','reviewOCRJob'].includes(op)){
    internal(u);let job:Row,source:string;
    if(op==='createOCRJob'){source=id;const input=await this.sourceVersion(sql,u,source,'upload');requireThat(['application/pdf','image/jpeg','image/png'].includes(input.v.mime),422,'OCR_FORMAT_UNSUPPORTED','OCR solo admite PDF e imágenes.');if(azureConfigured()){job=await this.startAzureOCR(sql,u,input);}else{if(!process.env.OCR_PROCESSOR_URL)throw unavailable('Motor OCR');const oid=randomUUID();await sql.query('INSERT INTO ocr_jobs(id,firm_id,source_version_id,requested_by) VALUES($1,$2,$3,$4)',[oid,u.firm_id,id,u.id]);const {d}=await this.sourceVersion(sql,u,id,'upload');await enqueue(sql,u,'ocr',oid,d.case_id,{language:b.language});await audit(sql,u,oid,op,d.case_id);job=await one(sql,'SELECT * FROM ocr_jobs WHERE id=$1',[oid]);}}
    else{job=await one(sql,`SELECT * FROM ocr_jobs WHERE id=$1 AND firm_id=$2${op==='reviewOCRJob'?' FOR UPDATE':''}`,[id,u.firm_id]);if(!job)throw missing();source=job.source_version_id;}
    const {d,v}=await this.sourceVersion(sql,u,source,'upload');
    if(op==='getOCRJob'&&job.status==='processing'&&job.engine===AZURE_ENGINE)job=await this.advanceAzureOCR(sql,u,job,d.case_id);
    if(op==='reviewOCRJob'){
      requireThat(b.sourceVersionId===source&&b.revision===job.revision&&['needs_review','reviewed'].includes(job.status),409,'OCR_REVISION_CHANGED','Revisa la versión y revisión vigentes.');const pages=(await sql.query('SELECT * FROM ocr_pages WHERE job_id=$1 AND firm_id=$2 ORDER BY page FOR UPDATE',[id,u.firm_id])).rows;requireThat(b.pages.length<=10&&new Set(b.pages.map((r:Row)=>r.page)).size===b.pages.length&&b.pages.every((r:Row)=>pages.some(p=>p.page===r.page)&&r.text.length<=50000),422,'OCR_PAGES_INVALID','Revisa hasta diez páginas existentes por solicitud.');for(const reviewed of b.pages){const p=pages.find(p=>p.page===reviewed.page)!;await sql.query('UPDATE ocr_pages SET reviewed_text=$1,reviewed_by=$2,reason=$3,history=history||$4::jsonb WHERE id=$5 AND firm_id=$6',[reviewed.text,u.id,b.reason,JSON.stringify([{text:p.reviewed_text,reviewerId:p.reviewed_by,reason:p.reason,at:new Date().toISOString()}]),p.id,u.firm_id]);}const pending=await one(sql,'SELECT 1 FROM ocr_pages WHERE job_id=$1 AND firm_id=$2 AND reviewed_text IS NULL LIMIT 1',[id,u.firm_id]);const status=pending?'needs_review':'reviewed';await sql.query('UPDATE ocr_jobs SET status=$1,revision=revision+1 WHERE id=$2 AND firm_id=$3',[status,id,u.firm_id]);job={...job,status,revision:job.revision+1};await audit(sql,u,id,op,d.case_id,b.reason);
    }
    const page=Number(q.page||1);requireThat(Number.isSafeInteger(page)&&page>=1,400,'INVALID_PAGE','Página no válida.');const pages=(await sql.query('SELECT * FROM ocr_pages WHERE job_id=$1 AND firm_id=$2 ORDER BY page LIMIT 11 OFFSET $3',[job.id,u.firm_id,(page-1)*10])).rows;return {id:job.id,sourceVersionId:source,status:job.status,engine:job.engine||undefined,engineVersion:job.engine_version||undefined,pages:pages.slice(0,10).map(p=>({page:p.page,rawText:p.raw_text,reviewedText:p.reviewed_text||undefined,confidence:p.confidence===null?undefined:Number(p.confidence)})),nextPage:pages.length>10?page+1:undefined,errorCode:job.error_code||undefined,revision:job.revision};
  }
  return undefined;
 }
 private async binary(key:string,mime:string,filename:string,range?:string){const head=await this.storage.head(key),selected=rangeFor(range,head.size),binary=await this.storage.read(key,selected);return {binary,mime,filename,status:selected?206:200,headers:{'Accept-Ranges':'bytes',...(selected?{'Content-Range':`bytes ${selected.start}-${selected.end}/${head.size}`}:{})}};}
}
