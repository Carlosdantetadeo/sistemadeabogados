import {randomUUID} from 'node:crypto';
import {Sql,one,Row} from './db.js';
import {User,caseAccess,direction,manage,maximum,activeAccount,audit,version} from './policy.js';
import {requireThat,missing} from './errors.js';
import {pagination} from './paging.js';

// Exceptional support access (R01 R16 R17, P10, D01). Never a global profile: two designated
// custodians approve a reasoned, case-scoped, time-boxed grant that expires on its own.
export const SUPPORT_EXCLUDED=['economic','manage_access','delete_document'];
export const SUPPORT_MAX_HOURS=24;
const iso=(v:any)=>v instanceof Date?v.toISOString():new Date(v).toISOString();
async function view(sql:Sql,r:Row){
 const approvers=(await sql.query("SELECT approver_id FROM support_access_approvals WHERE request_id=$1 AND firm_id=$2 AND decision='approve' ORDER BY created_at,id",[r.id,r.firm_id])).rows.map(a=>a.approver_id);
 // Expiry is derived from valid_until rather than stored, so it holds even inside a rolled-back request.
 const status=['pending','active'].includes(r.status)&&new Date(r.valid_until)<=new Date()?'expired':r.status;
 return {id:r.id,caseId:r.case_id,userId:r.user_id,requestedBy:r.requested_by,actions:r.actions,reason:r.reason,validUntil:iso(r.valid_until),status,approverIds:approvers,...(r.grant_id?{grantId:r.grant_id}:{}),createdAt:iso(r.created_at),version:r.version};
}
export class SupportAccess {
 async handle(op:string,sql:Sql,u:User,id:string,b:Row,q:Row):Promise<any>{
  if(op==='listSupportAccess'){
   manage(u);await caseAccess(sql,u,id,'manage_access');const p=pagination(q,u,op+id);
   const rows=(await sql.query('SELECT * FROM support_access_requests WHERE case_id=$1 AND firm_id=$2 ORDER BY created_at,id LIMIT $3 OFFSET $4',[id,u.firm_id,p.limit+1,p.offset])).rows;
   return p.page(await Promise.all(rows.map(r=>view(sql,r))));
  }
  if(op==='createSupportAccess'){
   manage(u);const c=await caseAccess(sql,u,id,'manage_access',true);
   const target=await activeAccount(sql,u,b.userId,['manager','superadmin','lawyer','assistant']);
   requireThat(target.person_id!==u.person_id,422,'SELF_SUPPORT','Solicita el acceso para otra persona.');
   requireThat(b.actions.every((a:string)=>maximum[target.role].includes(a)&&!SUPPORT_EXCLUDED.includes(a)),422,'INCOMPATIBLE_PERMISSIONS','Acciones incompatibles con el perfil o con un acceso de soporte.');
   const until=new Date(b.validUntil);requireThat(Number.isFinite(until.getTime()),422,'INVALID_PERIOD','Caducidad no válida.');
   // Database time, the same clock the table constraint uses.
   requireThat((await one(sql,`SELECT $1::timestamptz>now() AND $1::timestamptz<=now()+interval '${SUPPORT_MAX_HOURS} hours' ok`,[until])).ok,422,'INVALID_PERIOD',`La caducidad debe ser futura y de hasta ${SUPPORT_MAX_HOURS} horas.`);
   const rid=randomUUID();
   await sql.query('INSERT INTO support_access_requests(id,firm_id,case_id,user_id,requested_by,actions,reason,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[rid,u.firm_id,c.id,target.id,u.id,b.actions,b.reason,until]);
   await audit(sql,u,rid,op,c.id,b.reason,undefined,{userId:target.id,actions:b.actions,validUntil:until.toISOString()});
   return view(sql,await one(sql,'SELECT * FROM support_access_requests WHERE id=$1',[rid]));
  }
  if(op==='decideSupportAccess'){
   const r=await one(sql,'SELECT * FROM support_access_requests WHERE id=$1 AND firm_id=$2 FOR UPDATE',[id,u.firm_id]);if(!r)throw missing();
   requireThat(direction(u)&&(u as Row).custodian===true,403,'CUSTODIAN_REQUIRED','Solo un custodio designado decide accesos excepcionales.');
   await caseAccess(sql,u,r.case_id,'manage_access');version(r,b);
   const parties=(await sql.query('SELECT person_id FROM users WHERE id=ANY($1) AND firm_id=$2',[[r.requested_by,r.user_id],u.firm_id])).rows.map(x=>x.person_id);
   requireThat(!parties.includes(u.person_id),403,'SELF_APPROVAL','Quien solicita o recibe el acceso no puede decidirlo.');
   requireThat(r.status==='pending',409,'SUPPORT_NOT_PENDING','La solicitud ya fue decidida.');
   requireThat((await one(sql,'SELECT valid_until>now() ok FROM support_access_requests WHERE id=$1',[id])).ok,409,'SUPPORT_EXPIRED','La solicitud venció sin aprobarse.');
   requireThat(!await one(sql,'SELECT 1 FROM support_access_approvals WHERE request_id=$1 AND person_id=$2',[id,u.person_id]),409,'ALREADY_DECIDED','Esta persona ya decidió la solicitud.');
   await sql.query('INSERT INTO support_access_approvals(id,firm_id,request_id,approver_id,person_id,decision,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),u.firm_id,id,u.id,u.person_id,b.decision,b.reason]);
   let status='pending',grantId:string|null=null;
   if(b.decision==='reject')status='rejected';
   else if((await one(sql,"SELECT count(*)::integer n FROM support_access_approvals WHERE request_id=$1 AND decision='approve'",[id])).n>=2){
    // Revalidate the beneficiary at activation: never grant to an inactive or demoted account.
    const target=await activeAccount(sql,u,r.user_id,['manager','superadmin','lawyer','assistant']);
    requireThat(r.actions.every((a:string)=>maximum[target.role].includes(a)),422,'INCOMPATIBLE_PERMISSIONS','El perfil de la cuenta cambió; solicita un nuevo acceso.');
    grantId=randomUUID();status='active';
    await sql.query('INSERT INTO case_grants(id,firm_id,case_id,user_id,actions,valid_from,valid_until,granted_by,reason) VALUES($1,$2,$3,$4,$5,now(),$6,$7,$8)',[grantId,u.firm_id,r.case_id,r.user_id,r.actions,r.valid_until,u.id,'Soporte excepcional: '+r.reason]);
   }
   await sql.query('UPDATE support_access_requests SET status=$1,grant_id=COALESCE($2,grant_id),version=version+1 WHERE id=$3',[status,grantId,id]);
   await audit(sql,u,id,op,r.case_id,b.reason,{status:r.status},{status,decision:b.decision});
   return view(sql,await one(sql,'SELECT * FROM support_access_requests WHERE id=$1',[id]));
  }
  if(op==='revokeSupportAccess'){
   manage(u);const r=await one(sql,'SELECT * FROM support_access_requests WHERE id=$1 AND firm_id=$2 FOR UPDATE',[id,u.firm_id]);if(!r)throw missing();
   await caseAccess(sql,u,r.case_id,'manage_access');version(r,b);
   requireThat(['pending','active'].includes(r.status)&&new Date(r.valid_until)>new Date(),409,'SUPPORT_NOT_REVOCABLE','La solicitud ya no está vigente.');
   if(r.grant_id)await sql.query('UPDATE case_grants SET revoked_at=now(),version=version+1 WHERE id=$1 AND revoked_at IS NULL',[r.grant_id]);
   await sql.query("UPDATE support_access_requests SET status='revoked',version=version+1 WHERE id=$1",[id]);
   await audit(sql,u,id,op,r.case_id,b.reason,{status:r.status},{status:'revoked'});
   return view(sql,await one(sql,'SELECT * FROM support_access_requests WHERE id=$1',[id]));
  }
  return undefined;
 }
}
