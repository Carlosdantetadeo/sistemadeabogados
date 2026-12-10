// Etapa 4: alta de cuentas con enlace de acceso, cuentas de portal por cliente y publicaciones visibles.
// El enlace lo genera Supabase Auth (admin generate_link) con la clave secreta del servidor; no se envía
// correo: la administración lo entrega a la persona (correo propio, WhatsApp) y vale una sola vez.
import {randomUUID} from 'node:crypto';
import {Sql,Row,one} from './db.js';
import {User,caseAccess,audit,internal,direction} from './policy.js';
import {missing,requireThat} from './errors.js';
import {pagination} from './paging.js';
import {userView} from './core.js';
import {allowedOrigin} from './auth.js';

/** Genera un enlace de un solo uso: invitación si la persona aún no existe en Supabase Auth; si ya existe, para crear una contraseña nueva. */
export async function accessLink(email:string,name:string,redirectTo:string){
  const base=process.env.SUPABASE_URL?.replace(/\/$/,''),key=process.env.SUPABASE_SECRET_KEY;
  if(!base||!key)return undefined;
  const call=(type:'invite'|'recovery')=>fetch(base+'/auth/v1/admin/generate_link',{method:'POST',signal:AbortSignal.timeout(10000),
    headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({type,email,redirect_to:redirectTo,...(type==='invite'?{data:{name}}:{})})});
  let r=await call('invite');
  if(!r.ok&&[400,409,422].includes(r.status))r=await call('recovery');
  requireThat(r.ok,503,'AUTH_LINK_FAILED','No se pudo generar el enlace de acceso. Revisa la configuración de Supabase Auth.');
  const j=await r.json() as any,link=j.action_link||j.properties?.action_link;requireThat(typeof link==='string'&&link.startsWith('https://'),503,'AUTH_LINK_FAILED','Supabase no devolvió el enlace de acceso.');
  return link as string;
}
const redirect=(b:Row)=>{requireThat(typeof b.redirectTo==='string'&&allowedOrigin(new URL(b.redirectTo).origin),422,'INVALID_REDIRECT','Dirección de regreso no permitida.');return new URL(b.redirectTo).origin+'/';};
/** Superadmin crea cualquier cuenta; gerencia solo cuentas de cliente para el portal. */
const canManage=(u:User,role:string)=>u.role==='superadmin'||(u.role==='manager'&&role==='client');

export class Accounts {
 async handle(op:string,sql:Sql,u:User,id:string,b:Row,q:Row):Promise<any>{
  if(!['createAccount','createAccessLink','listClientAccounts','listPortalAudience','listCasePublications','listPortalPublications'].includes(op))return undefined;
  if(op==='listPortalPublications'){
    requireThat(u.role==='client',403,'CLIENT_ONLY','Solo para clientes.');await caseAccess(sql,u,id);const p=pagination(q,u,op+id);
    const rows=(await sql.query(`SELECT p.*,r.data rev,d.title doc_title,v.sequence FROM publications p JOIN publication_audiences a ON a.publication_id=p.id AND a.firm_id=p.firm_id
      LEFT JOIN activity_revisions r ON r.id=p.activity_revision_id AND r.firm_id=p.firm_id LEFT JOIN document_versions v ON v.id=p.document_version_id AND v.firm_id=p.firm_id LEFT JOIN documents d ON d.id=v.document_id AND d.firm_id=v.firm_id
      WHERE p.case_id=$1 AND p.firm_id=$2 AND a.user_id=$3 AND p.revoked_at IS NULL AND (p.document_version_id IS NULL OR (d.status='available' AND d.classification='operational'))
      ORDER BY p.published_at DESC,p.id LIMIT $4 OFFSET $5`,[id,u.firm_id,u.id,p.limit+1,p.offset])).rows;
    let download=false;try{await caseAccess(sql,u,id,'download');download=true;}catch{/* solo lectura */}
    return p.page(rows.map(r=>r.activity_revision_id?{id:r.id,title:r.rev.title,publicText:r.rev.description,downloadAllowed:false,publishedAt:r.published_at}
      :{id:r.id,title:r.doc_title,publishedVersionId:r.document_version_id,versionSequence:r.sequence,downloadAllowed:download,publishedAt:r.published_at}));
  }
  internal(u);
  if(op==='createAccount'){
    const email=String(b.email).trim().toLowerCase();requireThat(canManage(u,b.role),403,'FORBIDDEN','Solo superadministración agrega personal; gerencia puede dar acceso al portal a clientes.');
    requireThat(b.role!=='client'||b.clientId,422,'CLIENT_REQUIRED','Indica el cliente al que pertenece la cuenta.');
    if(b.clientId)requireThat(b.role==='client'&&await one(sql,'SELECT 1 FROM clients WHERE id=$1 AND firm_id=$2',[b.clientId,u.firm_id]),422,'INVALID_CLIENT','Cliente no válido.');
    requireThat(!await one(sql,'SELECT 1 FROM users WHERE firm_id=$1 AND lower(email)=$2',[u.firm_id,email]),409,'EMAIL_EXISTS','Ya existe una cuenta con ese correo.');
    const to=redirect(b),uid=randomUUID();
    await sql.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[uid,u.firm_id,randomUUID(),email,String(b.name).trim(),b.role]);
    if(b.clientId)await sql.query('INSERT INTO client_memberships(user_id,client_id,firm_id) VALUES($1,$2,$3)',[uid,b.clientId,u.firm_id]);
    await audit(sql,u,uid,op,null,undefined,undefined,{role:b.role,clientId:b.clientId});
    const link=await accessLink(email,b.name,to);
    return {user:userView(await one(sql,'SELECT * FROM users WHERE id=$1',[uid])),accessLink:link,linkStatus:link?'created':'not_configured'};
  }
  if(op==='createAccessLink'){
    const target=await one(sql,'SELECT * FROM users WHERE id=$1 AND firm_id=$2',[id,u.firm_id]);if(!target)throw missing();
    requireThat(canManage(u,target.role),403,'FORBIDDEN','Acción no permitida.');requireThat(target.active,409,'ACCOUNT_DISABLED','La cuenta está desactivada.');
    const link=await accessLink(target.email,target.name,redirect(b));await audit(sql,u,id,op);
    return {user:userView(target),accessLink:link,linkStatus:link?'created':'not_configured'};
  }
  if(op==='listClientAccounts'){
    requireThat(direction(u),403,'FORBIDDEN','Solo gerencia.');requireThat(await one(sql,'SELECT 1 FROM clients WHERE id=$1 AND firm_id=$2',[id,u.firm_id]),404,'NOT_FOUND','No encontrado.');const p=pagination(q,u,op+id);
    return p.page((await sql.query('SELECT u.* FROM users u JOIN client_memberships m ON m.user_id=u.id AND m.firm_id=u.firm_id WHERE m.client_id=$1 AND u.firm_id=$2 ORDER BY u.name,u.id LIMIT $3 OFFSET $4',[id,u.firm_id,p.limit+1,p.offset])).rows.map(userView));
  }
  if(op==='listPortalAudience'){
    const c=await caseAccess(sql,u,id,'publish');const p=pagination(q,u,op+id);
    return p.page((await sql.query("SELECT u.* FROM users u JOIN client_memberships m ON m.user_id=u.id AND m.firm_id=u.firm_id JOIN projects pr ON pr.client_id=m.client_id AND pr.firm_id=m.firm_id WHERE pr.id=$1 AND u.firm_id=$2 AND u.role='client' AND u.active ORDER BY u.name,u.id LIMIT $3 OFFSET $4",[c.project_id,u.firm_id,p.limit+1,p.offset])).rows.map(r=>({id:r.id,name:r.name})));
  }
  // listCasePublications
  await caseAccess(sql,u,id);const p=pagination(q,u,op+id);
  const rows=(await sql.query(`SELECT p.*,r.data rev,d.title doc_title,d.id doc_id,v.sequence,
      coalesce((SELECT json_agg(json_build_object('id',x.id,'name',x.name) ORDER BY x.name) FROM publication_audiences a JOIN users x ON x.id=a.user_id AND x.firm_id=a.firm_id WHERE a.publication_id=p.id),'[]') audience
    FROM publications p LEFT JOIN activity_revisions r ON r.id=p.activity_revision_id AND r.firm_id=p.firm_id LEFT JOIN document_versions v ON v.id=p.document_version_id AND v.firm_id=p.firm_id LEFT JOIN documents d ON d.id=v.document_id AND d.firm_id=v.firm_id
    WHERE p.case_id=$1 AND p.firm_id=$2 AND (d.id IS NULL OR d.classification='operational') ORDER BY p.published_at DESC,p.id LIMIT $3 OFFSET $4`,[id,u.firm_id,p.limit+1,p.offset])).rows;
  return p.page(rows.map(r=>({id:r.id,kind:r.activity_revision_id?'activity':'document',title:r.activity_revision_id?r.rev.title:r.doc_title,documentId:r.doc_id||undefined,documentVersionId:r.document_version_id||undefined,
    versionSequence:r.sequence||undefined,revisionId:r.activity_revision_id||undefined,audience:typeof r.audience==='string'?JSON.parse(r.audience):r.audience,publishedAt:r.published_at,revokedAt:r.revoked_at||undefined,version:r.version})));
 }
}
