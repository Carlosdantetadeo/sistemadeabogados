import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,api,seedCase,seedDocument} from './support.js';
import {asUser,maximum} from '../src/policy.js';
import {initialGrant} from '../src/core.js';

// A09 — R17: transferring a case moves responsible/followup/backup and all pending work
// together, the prior responsible loses access unless kept as a collaborator, history and
// authors are preserved, and two concurrent transfers do not overwrite each other.
test('case transfer moves team and pending work together, prior responsible loses access, concurrent transfers do not overwrite (A09, R17)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  // A fresh lawyer with no prior grant on the case, plus a session so we can query as them.
  const newLawyer=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[newLawyer,x.firm,randomUUID(),'lawyer3@example.test','Lawyer Three','lawyer']);
  const newLawyerRow=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[newLawyer])).rows[0]);
  const credentials=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,newLawyerRow,true));
  x.sessions.newLawyer={cookie:`session=${credentials.session}; csrf=${credentials.csrf}`,csrf:credentials.csrf};

  // Prior team assignments (seedCase only grants; transfer must close these periods).
  for(const [uid,fn] of [[x.users.lawyer.id,'responsible'],[x.users.assistant.id,'followup'],[x.users.otherLawyer.id,'backup']])
   await x.db.query('INSERT INTO case_assignments(id,firm_id,case_id,user_id,function,granted_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),x.firm,caseId,uid,fn,x.users.admin.id,'Equipo inicial']);

  // One pending task and one active deadline, both owned by the prior responsible.
  const taskId=randomUUID();
  await x.db.query("INSERT INTO tasks(id,firm_id,case_id,assignee_id,status,data) VALUES($1,$2,$3,$4,'pending','{}')",[taskId,x.firm,caseId,x.users.lawyer.id]);
  const noticeId=randomUUID();
  await x.db.query("INSERT INTO notices(id,firm_id,case_id,registered_by,received_at,data) VALUES($1,$2,$3,$4,now(),'{}')",[noticeId,x.firm,caseId,x.users.lawyer.id]);
  const deadlineId=randomUUID();
  await x.db.query("INSERT INTO deadlines(id,firm_id,case_id,notice_id,registered_by,revision_id,status,due_on,responsible_id,backup_id,data) VALUES($1,$2,$3,$4,$5,$6,'active','2026-11-20',$7,$8,'{}')",[deadlineId,x.firm,caseId,noticeId,x.users.lawyer.id,randomUUID(),x.users.lawyer.id,x.users.otherLawyer.id]);

  const version=(await api(x,'get',`/cases/${caseId}`,'manager').expect(200)).body.version;
  const body=(over={})=>({newResponsibleId:newLawyer,followupId:x.users.assistant.id,backupId:x.users.otherLawyer.id,pendingAssignments:[{resourceId:taskId,assigneeId:newLawyer},{resourceId:deadlineId,assigneeId:newLawyer}],retainPriorAsCollaborator:false,reason:'Transferencia revisada',version,...over});

  // Only management transfers: a lawyer lacks manage_access.
  await api(x,'post',`/cases/${caseId}/transfers`,'lawyer','transfer-forbidden-lawyer1').send(body()).expect(403);
  // Guardrails, none of which mutate state.
  assert.equal((await api(x,'post',`/cases/${caseId}/transfers`,'manager','transfer-same-respons-01').send(body({newResponsibleId:x.users.lawyer.id})).expect(422)).body.code,'SAME_RESPONSIBLE');
  assert.equal((await api(x,'post',`/cases/${caseId}/transfers`,'manager','transfer-team-equal-001').send(body({backupId:x.users.assistant.id})).expect(422)).body.code,'INVALID_TEAM');
  assert.equal((await api(x,'post',`/cases/${caseId}/transfers`,'manager','transfer-missing-pend01').send(body({pendingAssignments:[{resourceId:taskId,assigneeId:newLawyer}]})).expect(422)).body.code,'PENDING_ASSIGNMENT_REQUIRED');

  // Two concurrent transfers on the same version: one wins, the other sees the version conflict.
  const race=await Promise.all(['transfer-concurrent-aaaa','transfer-concurrent-bbbb'].map(k=>api(x,'post',`/cases/${caseId}/transfers`,'manager',k).send(body())));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(race.find(r=>r.status===409)!.body.code,'VERSION_CONFLICT');

  // The case now carries the new team.
  const after=(await api(x,'get',`/cases/${caseId}`,'manager').expect(200)).body;
  assert.equal(after.responsibleId,newLawyer);
  assert.equal(after.followupId,x.users.assistant.id);
  assert.equal(after.backupId,x.users.otherLawyer.id);

  // Pending work moved with the transfer.
  assert.equal((await x.db.query('SELECT assignee_id FROM tasks WHERE id=$1',[taskId])).rows[0].assignee_id,newLawyer);
  const movedDeadline=(await x.db.query('SELECT responsible_id,backup_id FROM deadlines WHERE id=$1',[deadlineId])).rows[0];
  assert.equal(movedDeadline.responsible_id,newLawyer);
  assert.equal(movedDeadline.backup_id,x.users.otherLawyer.id);

  // The prior responsible lost access; the new one gained it.
  await api(x,'get',`/cases/${caseId}`,'lawyer').expect(404);
  await api(x,'get',`/cases/${caseId}`,'newLawyer').expect(200);
  assert.equal((await x.db.query('SELECT count(*)::integer n FROM case_grants WHERE case_id=$1 AND user_id=$2 AND revoked_at IS NULL',[caseId,x.users.lawyer.id])).rows[0].n,0);

  // History is preserved: the prior responsible period is closed, the new one is open.
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM case_assignments WHERE case_id=$1 AND user_id=$2 AND function='responsible' AND valid_until IS NOT NULL",[caseId,x.users.lawyer.id])).rows[0].n,1);
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM case_assignments WHERE case_id=$1 AND user_id=$2 AND function='responsible' AND valid_until IS NULL",[caseId,newLawyer])).rows[0].n,1);
 }finally{await x.close();}
});

test('case transfer can retain the prior responsible as a collaborator without publish (A09, R17)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const newLawyer=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[newLawyer,x.firm,randomUUID(),'lawyer4@example.test','Lawyer Four','lawyer']);
  const version=(await api(x,'get',`/cases/${caseId}`,'manager').expect(200)).body.version;
  await api(x,'post',`/cases/${caseId}/transfers`,'manager','transfer-retain-collab-1').send({newResponsibleId:newLawyer,followupId:x.users.assistant.id,backupId:x.users.otherLawyer.id,pendingAssignments:[],retainPriorAsCollaborator:true,reason:'Conserva al anterior como colaborador',version}).expect(200);
  // The prior responsible keeps a single active collaborator grant: can read, cannot publish.
  await api(x,'get',`/cases/${caseId}`,'lawyer').expect(200);
  const grants=(await x.db.query('SELECT actions FROM case_grants WHERE case_id=$1 AND user_id=$2 AND revoked_at IS NULL',[caseId,x.users.lawyer.id])).rows;
  assert.equal(grants.length,1);
  assert.ok(grants[0].actions.includes('read'));
  assert.ok(!grants[0].actions.includes('publish'));
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM case_assignments WHERE case_id=$1 AND user_id=$2 AND function='collaborator'",[caseId,x.users.lawyer.id])).rows[0].n,1);
 }finally{await x.close();}
});

// A06 — R16: management grants a narrow, compatible permission set per case; incompatible
// permissions are rejected regardless of the request body, and revoking a per-case grant never
// touches the global access that management holds by profile.
test('granular case grants reject incompatible permissions and per-case revocation leaves global access intact (A06, R16)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const grantee=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[grantee,x.firm,randomUUID(),'grantee@example.test','Grantee','lawyer']);
  const gu=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[grantee])).rows[0]);
  const cred=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,gu,true));
  x.sessions.grantee={cookie:`session=${cred.session}; csrf=${cred.csrf}`,csrf:cred.csrf};
  const version=async()=>(await api(x,'get',`/cases/${caseId}`,'manager').expect(200)).body.version;

  // A lawyer lacks manage_access and cannot grant.
  let v=await version();
  await api(x,'post',`/cases/${caseId}/grants`,'lawyer','grant-forbidden-lawyer01').send({userId:grantee,actions:['read'],validFrom:'2026-10-01T00:00:00Z',reason:'Intento',version:v}).expect(403);
  // An assistant cannot receive a permission outside their profile, however the body is crafted.
  v=await version();
  assert.equal((await api(x,'post',`/cases/${caseId}/grants`,'manager','grant-incompatible-0001').send({userId:x.users.assistant.id,actions:['economic'],validFrom:'2026-10-01T00:00:00Z',reason:'Intento',version:v}).expect(422)).body.code,'INCOMPATIBLE_PERMISSIONS');
  // validUntil before validFrom is rejected.
  v=await version();
  assert.equal((await api(x,'post',`/cases/${caseId}/grants`,'manager','grant-bad-period-00001').send({userId:grantee,actions:['read'],validFrom:'2026-10-01T00:00:00Z',validUntil:'2026-09-01T00:00:00Z',reason:'Intento',version:v}).expect(422)).body.code,'INVALID_PERIOD');
  // A compatible subset is granted and takes effect.
  v=await version();
  const grant=(await api(x,'post',`/cases/${caseId}/grants`,'manager','grant-read-upload-00001').send({userId:grantee,actions:['read','download','upload'],validFrom:'2026-10-01T00:00:00Z',reason:'Colaboración de carga',version:v}).expect(201)).body;
  assert.deepEqual([...grant.effectiveActions].sort(),['download','read','upload']);
  await api(x,'get',`/cases/${caseId}`,'grantee').expect(200);

  // Revoking the per-case grant cuts the grantee but never the global access of management.
  await api(x,'post',`/grants/${grant.id}/revoke`,'manager','grant-revoke-000000001').send({version:grant.version,reason:'Fin de la colaboración'}).expect(200);
  await api(x,'get',`/cases/${caseId}`,'grantee').expect(404);
  await api(x,'get',`/cases/${caseId}`,'manager').expect(200);
  await api(x,'get',`/cases/${caseId}`,'admin').expect(200);
 }finally{await x.close();}
});

// A10 — R17: a temporal delegation only grants access inside its validity window, and work is
// never delegated to a deactivated account.
test('temporal delegation only grants access within its validity window and never to an inactive account (A10, R17)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const delegatee=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[delegatee,x.firm,randomUUID(),'delegatee@example.test','Delegatee','lawyer']);
  const du=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[delegatee])).rows[0]);
  const cred=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,du,true));
  x.sessions.delegatee={cookie:`session=${cred.session}; csrf=${cred.csrf}`,csrf:cred.csrf};
  const inactive=randomUUID();
  await x.db.query("INSERT INTO users(id,firm_id,person_id,email,name,role,active) VALUES($1,$2,$3,$4,$5,'lawyer',false)",[inactive,x.firm,randomUUID(),'inactive@example.test','Inactive']);
  const version=async()=>(await api(x,'get',`/cases/${caseId}`,'manager').expect(200)).body.version;
  const delegate=(key,v,over)=>api(x,'post',`/cases/${caseId}/delegations`,'manager',key).send({userId:delegatee,actions:['read'],validFrom:'2020-01-01T00:00:00Z',validUntil:'2099-01-01T00:00:00Z',reason:'Delegación temporal',version:v,...over});

  // A deactivated account is never assigned work.
  let v=await version();
  assert.equal((await api(x,'post',`/cases/${caseId}/delegations`,'manager','deleg-inactive-0000001').send({userId:inactive,actions:['read'],validFrom:'2020-01-01T00:00:00Z',validUntil:'2099-01-01T00:00:00Z',reason:'Cuenta inactiva',version:v}).expect(422)).body.code,'INVALID_ACCOUNT');
  // A future window is not yet effective.
  v=await version();
  await delegate('deleg-future-00000001',v,{validFrom:'2099-01-01T00:00:00Z',validUntil:'2100-01-01T00:00:00Z'}).expect(201);
  await api(x,'get',`/cases/${caseId}`,'delegatee').expect(404);
  // An elapsed window has expired.
  v=await version();
  await delegate('deleg-expired-0000001',v,{validFrom:'2020-01-01T00:00:00Z',validUntil:'2020-06-01T00:00:00Z'}).expect(201);
  await api(x,'get',`/cases/${caseId}`,'delegatee').expect(404);
  // An open current window grants access.
  v=await version();
  await delegate('deleg-active-00000001',v,{}).expect(201);
  await api(x,'get',`/cases/${caseId}`,'delegatee').expect(200);
 }finally{await x.close();}
});

// A17 — R06: a task cannot be assigned outside the case team; an assistant may only change the
// status of their own task; cancelling needs a reason; and the client never sees internal tasks.
test('tasks stay within the case team: outsiders rejected, assistants change only their own, clients never see them (A17, R06)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  // A lawyer of the firm with no grant on this case.
  const outsider=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[outsider,x.firm,randomUUID(),'outsider@example.test','Outsider','lawyer']);

  // Management opens tasks for two team members.
  const lawyerTask=(await api(x,'post',`/cases/${caseId}/tasks`,'manager','task-lawyer-000000001').send({title:'Preparar escrito',assigneeId:x.users.lawyer.id,priority:'normal',dueOn:'2026-11-10'}).expect(201)).body;
  const assistantTask=(await api(x,'post',`/cases/${caseId}/tasks`,'manager','task-assistant-0000001').send({title:'Revisar anexos',assigneeId:x.users.assistant.id,priority:'normal',dueOn:'2026-11-10'}).expect(201)).body;
  // Assigning to an account without case access is rejected.
  assert.equal((await api(x,'post',`/cases/${caseId}/tasks`,'manager','task-outsider-0000001').send({title:'Tarea inválida',assigneeId:outsider,priority:'normal',dueOn:'2026-11-10'}).expect(422)).body.code,'INVALID_TEAM');

  // The assistant advances their own task.
  await api(x,'patch',`/tasks/${assistantTask.id}`,'assistant').send({status:'in_progress',version:assistantTask.version}).expect(200);
  // ...but cannot touch the lawyer's task.
  await api(x,'patch',`/tasks/${lawyerTask.id}`,'assistant').send({status:'completed',version:lawyerTask.version}).expect(403);
  // Cancelling requires a reason.
  assert.equal((await api(x,'patch',`/tasks/${lawyerTask.id}`,'lawyer').send({status:'cancelled',version:lawyerTask.version}).expect(422)).body.code,'REASON_REQUIRED');

  // The client portal never exposes internal tasks.
  await api(x,'get',`/cases/${caseId}/tasks`,'client').expect(403);
 }finally{await x.close();}
});

// A07 — R16 R17: once a lawyer's access to E1 is withdrawn, a saved download link stops working,
// a report already requested (ready or still queued) no longer delivers content, searches stop
// returning E1, and their authored history stays visible to the current team.
test('withdrawing access cuts saved downloads, in-flight reports and search, while history stays with the team (A07, R16 R17)',async()=>{
 const x=await setup();try{
  const {caseId,project}=await seedCase(x),doc=await seedDocument(x,caseId);
  const code=(await x.db.query('SELECT code FROM cases WHERE id=$1',[caseId])).rows[0].code;
  const savedLink=`/versions/${doc.ver}/download`;

  // Before the revocation the lawyer can download, search and export.
  const original=await api(x,'get',savedLink,'lawyer').expect(200);
  assert.equal(Buffer.from(original.body).toString(),doc.body.toString());
  assert.ok((await api(x,'get',`/cases?q=${encodeURIComponent(code)}`,'lawyer').expect(200)).body.items.some((c:any)=>c.id===caseId));
  const ready=(await api(x,'post',`/projects/${project}/reports`,'lawyer').send({format:'csv'}).expect(202)).body;
  assert.equal((await x.runtime.worker.runOnce()).status,'completed');
  await api(x,'get',`/reports/${ready.id}/download`,'lawyer').expect(200);
  const queued=(await api(x,'post',`/projects/${project}/reports`,'lawyer').send({format:'csv'}).expect(202)).body;

  // Management withdraws the lawyer's grant on E1.
  const grant=(await x.db.query('SELECT id,version FROM case_grants WHERE case_id=$1 AND user_id=$2 AND revoked_at IS NULL',[caseId,x.users.lawyer.id])).rows[0];
  await api(x,'post',`/grants/${grant.id}/revoke`,'lawyer','a07-revoke-by-lawyer-01').send({reason:'Intento sin gestión de accesos',version:grant.version}).expect(403);
  await api(x,'post',`/grants/${grant.id}/revoke`,'manager','a07-revoke-lawyer-grant').send({reason:'Retiro de acceso al expediente',version:grant.version}).expect(200);

  // The saved link no longer serves the file, not even a byte range, and does not reveal it exists.
  await api(x,'get',savedLink,'lawyer').expect(404);
  await api(x,'get',savedLink,'lawyer').set('Range','bytes=0-3').expect(404);
  await api(x,'get',`/cases/${caseId}`,'lawyer').expect(404);

  // A report that was already ready is regenerated under current permissions: no content.
  await api(x,'get',`/reports/${ready.id}/download`,'lawyer').expect(404);
  // A report still in the queue completes in the worker, but its download is refused too.
  await x.runtime.worker.runOnce();
  await api(x,'get',`/reports/${queued.id}/download`,'lawyer').expect(404);

  // Searches and listings no longer include E1, by code or unfiltered.
  assert.equal((await api(x,'get',`/cases?q=${encodeURIComponent(code)}`,'lawyer').expect(200)).body.items.length,0);
  assert.ok(!(await api(x,'get','/cases','lawyer').expect(200)).body.items.some((c:any)=>c.id===caseId));

  // The current team still sees the lawyer's authored history, and the revocation itself.
  const history=(await api(x,'get',`/cases/${caseId}/history`,'otherLawyer').expect(200)).body.items;
  assert.ok(history.some((h:any)=>h.actorId===x.users.lawyer.id&&h.action==='downloadVersion'));
  assert.ok(history.some((h:any)=>h.actorId===x.users.manager.id&&h.action==='revokeGrant'));
  await api(x,'get',`/cases/${caseId}/history`,'lawyer').expect(404);
 }finally{await x.close();}
});

// A08 — R01 R16 R17: changing an active account's profile rewrites its scope. Promotion to
// management grants global consultation and access management without economic grants; demotion
// keeps only compatible current grants; suspension removes all access; the last superadmin cannot
// be removed without a replacement. Every profile change ends the account's open sessions.
// The exceptional support access with two custodian approvals is covered in support-access.test.ts.
test('profile changes rewrite scope without economic grants, suspension removes access, last superadmin is protected (A08, R01 R16 R17)',async()=>{
 const x=await setup();try{
  const e1=await seedCase(x),e2=await seedCase(x);
  const login=async(name:string,id:string)=>{const row=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[id])).rows[0]);const s=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,row,true));x.sessions[name]={cookie:`session=${s.session}; csrf=${s.csrf}`,csrf:s.csrf};};
  const userVersion=async(id:string)=>(await x.db.query('SELECT version FROM users WHERE id=$1',[id])).rows[0].version;
  const change=async(id:string,body:object,status:number,actor='admin')=>api(x,'patch',`/users/${id}`,actor).send({reason:'Cambio de perfil revisado',version:await userVersion(id),...body}).expect(status);

  // A lawyer assigned to E1 only.
  const pid=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[pid,x.firm,randomUUID(),'promoted@example.test','Promoted','lawyer']);
  await initialGrant(x.db,x.users.admin,e1.caseId,pid,maximum.lawyer,'Asignación a E1');
  await login('promoted',pid);
  await api(x,'get',`/cases/${e1.caseId}`,'promoted').expect(200);
  await api(x,'get',`/cases/${e2.caseId}`,'promoted').expect(404);
  await api(x,'get',`/cases/${e2.caseId}/grants`,'promoted').expect(404);

  // Only superadministration changes profiles.
  await change(pid,{role:'manager'},403,'manager');

  // Promotion to manager: the open session ends; the new one has global consultation and access management.
  assert.equal((await change(pid,{role:'manager'},200)).body.role,'manager');
  await api(x,'get',`/cases/${e1.caseId}`,'promoted').expect(401);
  await login('promoted',pid);
  await api(x,'get',`/cases/${e2.caseId}`,'promoted').expect(200);
  await api(x,'get',`/cases/${e2.caseId}/grants`,'promoted').expect(200);
  assert.ok((await api(x,'get','/cases','promoted').expect(200)).body.items.some((c:any)=>c.id===e2.caseId));
  // Gerencia ve la economía de todo su estudio por su perfil (simplificación 2026-12-09), sin crear permisos económicos.
  await api(x,'get',`/cases/${e1.caseId}/costs`,'promoted').expect(200);
  assert.equal((await x.db.query('SELECT count(*)::integer n FROM project_grants WHERE user_id=$1',[pid])).rows[0].n,0);
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM case_grants WHERE user_id=$1 AND 'economic'=ANY(actions)",[pid])).rows[0].n,0);

  // Demotion to assistant: global scope is gone; only the compatible part of the E1 grant remains.
  await change(pid,{role:'assistant'},200);
  await login('promoted',pid);
  await api(x,'get',`/cases/${e2.caseId}`,'promoted').expect(404);
  await api(x,'get',`/cases/${e2.caseId}/grants`,'promoted').expect(404);
  await api(x,'get',`/cases/${e1.caseId}`,'promoted').expect(200);
  const live=(await x.db.query('SELECT case_id,actions FROM case_grants WHERE user_id=$1 AND revoked_at IS NULL',[pid])).rows;
  assert.deepEqual(live.map(g=>g.case_id),[e1.caseId]);
  assert.ok(live[0].actions.every((a:string)=>maximum.assistant.includes(a)));
  assert.ok(!live[0].actions.includes('edit')&&!live[0].actions.includes('publish'));
  // The earlier, wider grant period is closed, not rewritten.
  assert.ok((await x.db.query('SELECT count(*)::integer n FROM case_grants WHERE user_id=$1 AND revoked_at IS NOT NULL',[pid])).rows[0].n>=1);

  // Suspension: the session stops working and a fresh one is refused; coverage is alerted, not reassigned.
  await change(pid,{active:false},200);
  await api(x,'get',`/cases/${e1.caseId}`,'promoted').expect(401);
  await login('promoted',pid);
  await api(x,'get',`/cases/${e1.caseId}`,'promoted').expect(401);
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM jobs WHERE kind='coverage_alert' AND resource_id=$1",[pid])).rows[0].n,1);

  // The only superadmin can be neither deactivated nor demoted.
  assert.equal((await change(x.users.admin.id,{active:false},409)).body.code,'LAST_SUPERADMIN');
  assert.equal((await change(x.users.admin.id,{role:'manager'},409)).body.code,'LAST_SUPERADMIN');
  // With a replacement in place, it can.
  await change(x.users.manager.id,{role:'superadmin'},200);
  await change(x.users.admin.id,{role:'manager'},200);
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM users WHERE firm_id=$1 AND active AND role='superadmin'",[x.firm])).rows[0].n,1);
  // Each change is audited with before and after.
  assert.equal((await x.db.query("SELECT count(*)::integer n FROM audit_events WHERE resource_id=$1 AND action='updateUser'",[pid])).rows[0].n,3);
 }finally{await x.close();}
});
