import {randomUUID} from 'node:crypto';
import {Sql,one,Row} from './db.js';
import {User,caseAccess,economic,internal,audit,version} from './policy.js';
import {requireThat,missing} from './errors.js';
import {caseView} from './core.js';
import {Documents} from './documents.js';
import {JudicialAction,JudicialFields,normalizeAction,normalizeFields,normalizeParty,parseJudicialText,sameNumber} from './judicial-parser.js';

const MAX_ACTIONS=300,MAX_PARTIES=50;
const fmt=(iso?:string)=>iso?iso.split('-').reverse().join('/'):'';
/** Una actuación del seguimiento judicial convertida en actuación del expediente, siempre con el mismo formato. */
function activityData(a:JudicialAction,source:string){
  const resolution=!!a.resolucion||!!a.acto&&a.acto!=='ESCRITO';
  const title=(resolution?`Resolución ${a.resolucion??''}`.trim()+(a.acto?' · '+a.acto:''):`Escrito${a.acto&&a.acto!=='ESCRITO'?' · '+a.acto:''}`).slice(0,200);
  const details=[a.fojas&&'Fojas: '+a.fojas,a.tipoNotificacion&&'Notificación: '+a.tipoNotificacion,a.proveido&&'Proveído: '+fmt(a.proveido)].filter(Boolean).join(' · ');
  const description=[a.sumilla,a.descripcion&&a.descripcion!==a.sumilla?'Descripción: '+a.descripcion:'',details,`Fuente: ${source==='ocr'?'texto OCR revisado':'reporte del expediente judicial (CEJ)'}.`].filter(Boolean).join('\n').slice(0,4000);
  return {type:resolution?'resolucion':'escrito',title,description,occurredAt:`${a.fecha}T${a.hora??'00:00'}:00-05:00`,judicialKey:a.key,judicial:a,importedFrom:source};
}

export class Judicial {
 constructor(private readonly documents:Documents){}
 /** Texto revisado (o crudo si no hay revisión) de un OCR del mismo expediente, con los mismos permisos que el OCR. */
 private async ocrText(sql:Sql,u:User,caseId:string,jobId:string){
  const job=await one(sql,'SELECT * FROM ocr_jobs WHERE id=$1 AND firm_id=$2',[jobId,u.firm_id]);if(!job)throw missing();
  const {d,c}=await this.documents.sourceVersion(sql,u,job.source_version_id,'upload');requireThat(d.case_id===caseId,404,'NOT_FOUND','El texto no pertenece a este expediente.');
  if(d.classification==='financial')await economic(sql,u,c);
  requireThat(['needs_review','reviewed'].includes(job.status),409,'OCR_NOT_READY','El texto del documento aún no está listo.');
  const pages=(await sql.query('SELECT page,coalesce(reviewed_text,raw_text) text FROM ocr_pages WHERE job_id=$1 AND firm_id=$2 ORDER BY page',[jobId,u.firm_id])).rows;
  return pages.map((p:Row)=>p.text).join('\n');
 }
 private async existingKeys(sql:Sql,u:User,caseId:string){return new Set((await sql.query("SELECT data->>'judicialKey' k FROM activities WHERE case_id=$1 AND firm_id=$2 AND data ? 'judicialKey'",[caseId,u.firm_id])).rows.map((r:Row)=>r.k));}

 async handle(op:string,sql:Sql,u:User,id:string,b:Row):Promise<any>{
  if(op==='extractJudicial'){
   internal(u);const c=await caseAccess(sql,u,id,'edit');
   let text:string;
   if(b.source==='ocr'){requireThat(b.ocrJobId,422,'OCR_REQUIRED','Elige el texto OCR del documento.');text=await this.ocrText(sql,u,id,b.ocrJobId);}
   else{requireThat(typeof b.text==='string'&&b.text.trim().length>=20,422,'TEXT_REQUIRED','Pega el texto completo del reporte.');text=b.text;}
   const draft=parseJudicialText(text);
   requireThat(draft.recognized>0,422,'NOT_RECOGNIZED','No se reconocieron datos de un expediente judicial en el texto.');
   if(draft.fields.numero&&c.judicial_number&&!sameNumber(c.judicial_number,draft.fields.numero))draft.warnings.unshift(`El número leído (${draft.fields.numero}) no coincide con el del expediente (${c.judicial_number}).`);
   const keys=await this.existingKeys(sql,u,id);
   return {source:b.source,currentNumber:c.judicial_number||undefined,...draft,actions:draft.actions.map(a=>({...a,exists:keys.has(a.key)}))};
  }
  if(op==='importJudicial'){
   internal(u);const c=await caseAccess(sql,u,id,'edit',true);version(c,b);
   requireThat(b.actions.length<=MAX_ACTIONS&&b.parties.length<=MAX_PARTIES,422,'TOO_MANY_ROWS','Importa como máximo 300 movimientos y 50 partes.');
   // Lo que el usuario confirmó se vuelve a normalizar: el servidor decide el formato final.
   const warnings:string[]=[],fields:JudicialFields=normalizeFields(b.fields,warnings);
   const parties=b.parties.map(normalizeParty).filter(Boolean);
   const actions=b.actions.map(normalizeAction);requireThat(actions.every(Boolean),422,'INVALID_ACTION_DATE','Cada movimiento necesita una fecha válida.');
   requireThat(Object.keys(fields).length||parties.length||actions.length,422,'NOTHING_TO_IMPORT','No hay datos para importar.');
   requireThat(!fields.numero||!c.judicial_number||sameNumber(c.judicial_number,fields.numero),409,'JUDICIAL_NUMBER_MISMATCH','El número del reporte no coincide con el del expediente. Revisa que sea el mismo proceso.');
   if(actions.length)await caseAccess(sql,u,id,'activity');
   const previous=c.data.judicial||{};
   const judicial={fields:{...(previous.fields||{}),...fields},parties:parties.length?parties:previous.parties||[],source:b.source,importedAt:new Date().toISOString(),importedBy:u.id};
   const patch:Row={judicial};if(fields.etapa)patch.stage=fields.etapa;
   await sql.query('UPDATE cases SET judicial_number=coalesce($1,judicial_number),authority=coalesce($2,authority),data=data||$3::jsonb,version=version+1 WHERE id=$4 AND firm_id=$5',[fields.numero??null,fields.organo??null,JSON.stringify(patch),id,u.firm_id]);
   const keys=await this.existingKeys(sql,u,id);let created=0,skipped=0;
   for(const a of actions as JudicialAction[]){
    if(keys.has(a.key)){skipped++;continue;}keys.add(a.key);
    const data=activityData(a,b.source),aid=randomUUID(),rev=randomUUID();
    await sql.query('INSERT INTO activities(id,firm_id,case_id,revision_id,author_id,data) VALUES($1,$2,$3,$4,$5,$6)',[aid,u.firm_id,id,rev,u.id,JSON.stringify(data)]);
    await sql.query('INSERT INTO activity_revisions(id,firm_id,activity_id,author_id,data) VALUES($1,$2,$3,$4,$5)',[rev,u.firm_id,aid,u.id,JSON.stringify(data)]);created++;
   }
   await audit(sql,u,id,op,id,b.reason||'Importación de datos judiciales',{judicialNumber:c.judicial_number,authority:c.authority,judicial:previous.fields||null},{fields,parties:parties.length,createdActivities:created,source:b.source});
   return {case:caseView(await caseAccess(sql,u,id)),createdActivities:created,skippedActivities:skipped,warnings};
  }
 }
}
