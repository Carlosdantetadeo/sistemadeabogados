import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,api,seedCase,seedDocument,Fixture} from './support.js';
import {asUser} from '../src/policy.js';

async function addUser(x:Fixture,name:string,role:string,personId=randomUUID()){
 const id=randomUUID();
 await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[id,x.firm,personId,name+'@example.test',name,role]);
 await login(x,name,id);return id;
}
async function login(x:Fixture,name:string,id:string){
 const row=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[id])).rows[0]);x.users[name]=row;
 const s=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,row,true));x.sessions[name]={cookie:`session=${s.session}; csrf=${s.csrf}`,csrf:s.csrf};
}
const hours=(h:number)=>new Date(Date.now()+h*3600000).toISOString();
const key=()=>'support-'+randomUUID();

// A08 — R01 R16 R17 (exceptional support access): requires two custodian approvals, reason,
// actions, case and expiry; never grants global scope by itself.
test('exceptional support access needs two independent custodians and grants only a case-scoped, expiring, revocable access (A08, R01 R16 R17)',async()=>{
 const x=await setup();try{
  const {caseId:e1}=await seedCase(x),e2=await seedCase(x),doc=await seedDocument(x,e1);
  const tech=await addUser(x,'tech','lawyer');
  const custodian2=await addUser(x,'custodian2','manager');
  const userVersion=async(id:string)=>(await x.db.query('SELECT version FROM users WHERE id=$1',[id])).rows[0].version;
  const designate=async(id:string,custodian:boolean,status=200)=>api(x,'patch',`/users/${id}`,'admin').send({custodian,reason:'Designación de custodios D01',version:await userVersion(id)}).expect(status);

  // D01: only direction accounts can be custodians, and only superadmin designates them.
  assert.equal((await designate(x.users.lawyer.id,true,422)).body.code,'CUSTODIAN_ROLE');
  await api(x,'patch',`/users/${custodian2}`,'manager').send({custodian:true,reason:'Intento de gerencia',version:await userVersion(custodian2)}).expect(403);
  assert.equal((await designate(custodian2,true)).body.custodian,true);
  await designate(x.users.admin.id,true);
  await login(x,'admin',x.users.admin.id);await login(x,'custodian2',custodian2);

  const request=(body:object,actor='manager',status=201)=>api(x,'post',`/cases/${e1}/support-access`,actor,key()).send({userId:tech,actions:['read','download'],validUntil:hours(4),reason:'Diagnóstico de incidencia de carga',...body}).expect(status);
  const decide=async(id:string,actor:string,decision:'approve'|'reject',status=200)=>{
   const version=(await x.db.query('SELECT version FROM support_access_requests WHERE id=$1',[id])).rows[0].version;
   return api(x,'post',`/support-access/${id}/approvals`,actor,key()).send({decision,reason:'Revisado por custodio',version}).expect(status);
  };

  // Only direction requests it; scope, reason and expiry are enforced.
  await request({},'lawyer',403);
  assert.equal((await request({actions:['read','economic']},'manager',422)).body.code,'INCOMPATIBLE_PERMISSIONS');
  assert.equal((await request({actions:['read','manage_access']},'manager',422)).body.code,'INCOMPATIBLE_PERMISSIONS');
  assert.equal((await request({validUntil:hours(25)},'manager',422)).body.code,'INVALID_PERIOD');
  assert.equal((await request({validUntil:hours(-1)},'manager',422)).body.code,'INVALID_PERIOD');
  await request({reason:'x'},'manager',400);
  assert.equal((await request({userId:x.users.manager.id},'manager',422)).body.code,'SELF_SUPPORT');
  assert.equal((await request({userId:x.users.client.id},'manager',422)).body.code,'INVALID_ACCOUNT');

  // A valid request is only pending: no access yet.
  const a=(await request({})).body;
  assert.equal(a.status,'pending');assert.deepEqual(a.approverIds,[]);assert.equal(a.grantId,undefined);
  await api(x,'get',`/cases/${e1}`,'tech').expect(404);

  // Independence: non-custodians, the requester and the beneficiary cannot decide.
  assert.equal((await decide(a.id,'manager','approve',403)).body.code,'CUSTODIAN_REQUIRED');
  assert.equal((await decide(a.id,'lawyer','approve',403)).body.code,'CUSTODIAN_REQUIRED');
  assert.equal((await decide(a.id,'tech','approve',403)).body.code,'CUSTODIAN_REQUIRED');
  // A custodian who is also the requester cannot approve their own request.
  const byCustodian=(await request({},'custodian2')).body;
  assert.equal((await decide(byCustodian.id,'custodian2','approve',403)).body.code,'SELF_APPROVAL');

  // First approval: still pending, still no access. The same person cannot approve twice.
  assert.equal((await decide(a.id,'admin','approve')).body.status,'pending');
  assert.equal((await decide(a.id,'admin','approve',409)).body.code,'ALREADY_DECIDED');
  await api(x,'get',`/cases/${e1}`,'tech').expect(404);

  // Second, independent approval: a grant limited to E1, the requested actions and the expiry.
  const active=(await decide(a.id,'custodian2','approve')).body;
  assert.equal(active.status,'active');
  assert.deepEqual(active.approverIds.sort(),[x.users.admin.id,custodian2].sort());
  const grant=(await x.db.query('SELECT case_id,actions,valid_until FROM case_grants WHERE id=$1',[active.grantId])).rows[0];
  assert.equal(grant.case_id,e1);assert.deepEqual(grant.actions,['read','download']);
  assert.equal(new Date(grant.valid_until).toISOString(),active.validUntil);
  await api(x,'get',`/cases/${e1}`,'tech').expect(200);
  await api(x,'get',`/versions/${doc.ver}/download`,'tech').expect(200);
  // Not global, and no other action than the ones approved.
  await api(x,'get',`/cases/${e2.caseId}`,'tech').expect(404);
  assert.deepEqual((await api(x,'get','/cases','tech').expect(200)).body.items.map((c:any)=>c.id),[e1]);
  await api(x,'post',`/cases/${e1}/activities`,'tech').send({type:'note',title:'Nota',description:'Sin permiso',occurredAt:new Date().toISOString()}).expect(403);
  await api(x,'get',`/cases/${e1}/grants`,'tech').expect(403);
  // A decided request cannot be decided again.
  assert.equal((await decide(a.id,'admin','reject',409)).body.code,'SUPPORT_NOT_PENDING');

  // Early revocation by direction cuts the next request and keeps the record.
  const revokeVersion=(await x.db.query('SELECT version FROM support_access_requests WHERE id=$1',[a.id])).rows[0].version;
  await api(x,'post',`/support-access/${a.id}/revoke`,'lawyer',key()).send({reason:'Intento sin gestión',version:revokeVersion}).expect(403);
  assert.equal((await api(x,'post',`/support-access/${a.id}/revoke`,'manager',key()).send({reason:'Incidencia resuelta',version:revokeVersion}).expect(200)).body.status,'revoked');
  await api(x,'get',`/cases/${e1}`,'tech').expect(404);
  await api(x,'get',`/versions/${doc.ver}/download`,'tech').expect(404);

  // A rejection ends the request; the other custodian can no longer approve it.
  const b=(await request({})).body;
  assert.equal((await decide(b.id,'admin','reject')).body.status,'rejected');
  assert.equal((await decide(b.id,'custodian2','approve',409)).body.code,'SUPPORT_NOT_PENDING');
  await api(x,'get',`/cases/${e1}`,'tech').expect(404);

  // A request whose expiry passes while pending cannot be approved.
  const c=(await request({})).body;
  await x.db.query("UPDATE support_access_requests SET created_at=now()-interval '3 hours',valid_until=now()-interval '1 minute' WHERE id=$1",[c.id]);
  assert.equal((await decide(c.id,'admin','approve',409)).body.code,'SUPPORT_EXPIRED');
  assert.equal((await api(x,'get',`/cases/${e1}/support-access`,'manager').expect(200)).body.items.find((r:any)=>r.id===c.id).status,'expired');

  // An approved access expires on its own.
  const d=(await request({})).body;await decide(d.id,'admin','approve');const dActive=(await decide(d.id,'custodian2','approve')).body;
  await api(x,'get',`/cases/${e1}`,'tech').expect(200);
  await x.db.query("UPDATE case_grants SET valid_from=now()-interval '3 hours',valid_until=now()-interval '1 minute' WHERE id=$1",[dActive.grantId]);
  await x.db.query("UPDATE support_access_requests SET created_at=now()-interval '3 hours',valid_until=now()-interval '1 minute' WHERE id=$1",[d.id]);
  await api(x,'get',`/cases/${e1}`,'tech').expect(404);
  const listed=(await api(x,'get',`/cases/${e1}/support-access`,'manager').expect(200)).body.items;
  assert.equal(listed.find((r:any)=>r.id===d.id).status,'expired');
  assert.deepEqual(listed.map((r:any)=>r.status).sort(),['expired','expired','pending','rejected','revoked'].sort());
  await api(x,'get',`/cases/${e1}/support-access`,'lawyer').expect(403);

  // Demoting a custodian removes the designation.
  const demoted=(await api(x,'patch',`/users/${custodian2}`,'admin').send({role:'lawyer',reason:'Cambio de funciones',version:await userVersion(custodian2)}).expect(200)).body;
  assert.equal(demoted.custodian,false);

  // Every step is audited against the case, with reasons.
  const audited=(await x.db.query("SELECT action,count(*)::integer n FROM audit_events WHERE case_id=$1 AND action LIKE '%SupportAccess' GROUP BY action ORDER BY action",[e1])).rows;
  assert.deepEqual(audited,[{action:'createSupportAccess',n:5},{action:'decideSupportAccess',n:5},{action:'revokeSupportAccess',n:1}]);
 }finally{await x.close();}
});

test('idempotent replays of support access decisions re-check custodian status',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const tech=await addUser(x,'tech','assistant');
  const custodian2=await addUser(x,'custodian2','manager');
  for(const id of [custodian2,x.users.admin.id]){const v=(await x.db.query('SELECT version FROM users WHERE id=$1',[id])).rows[0].version;await api(x,'patch',`/users/${id}`,'admin').send({custodian:true,reason:'Designación de custodios D01',version:v}).expect(200);}
  await login(x,'admin',x.users.admin.id);await login(x,'custodian2',custodian2);
  const r=(await api(x,'post',`/cases/${caseId}/support-access`,'manager',key()).send({userId:tech,actions:['read'],validUntil:hours(2),reason:'Soporte de importación'}).expect(201)).body;
  const replayKey=key(),body={decision:'approve',reason:'Revisado por custodio',version:r.version};
  await api(x,'post',`/support-access/${r.id}/approvals`,'custodian2',replayKey).send(body).expect(200);
  // The custodian loses the designation; replaying the stored answer is refused.
  const v=(await x.db.query('SELECT version FROM users WHERE id=$1',[custodian2])).rows[0].version;
  await api(x,'patch',`/users/${custodian2}`,'admin').send({custodian:false,reason:'Retiro de custodio',version:v}).expect(200);
  await login(x,'custodian2',custodian2);
  assert.equal((await api(x,'post',`/support-access/${r.id}/approvals`,'custodian2',replayKey).send(body).expect(403)).body.code,'CUSTODIAN_REQUIRED');
 }finally{await x.close();}
});
