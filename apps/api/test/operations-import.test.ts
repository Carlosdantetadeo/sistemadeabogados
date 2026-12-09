import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initialGrant} from '../src/core.js';
import {maximum,asUser} from '../src/policy.js';
import {setup,api,seedCase,seedDocument} from './support.js';
test('deadline proposals require independent identity, live source and filing evidence',async()=>{
 const x=await setup();try{
 const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);
 const notice=await api(x,'post',`/cases/${caseId}/notices`,'assistant').send({source:'Casilla revisada',receivedAt:'2026-10-31T10:00:00-05:00',supportVersionId:doc.ver,title:'Resolución'}).expect(201);
 const deadline=await api(x,'post',`/notices/${notice.body.id}/deadlines`,'assistant').send({title:'Subsanar',dueOn:'2026-11-05',basis:'Resolución de prueba',supportVersionId:doc.ver,supportPage:1,responsibleId:x.users.lawyer.id,backupId:x.users.otherLawyer.id}).expect(201);
 await api(x,'post',`/deadlines/${deadline.body.id}/verify`,'assistant','assistant-cannot-verify').send({revisionId:deadline.body.revisionId,decision:'verify',reason:'Verificación inválida',version:1}).expect(403);
 const verified=await api(x,'post',`/deadlines/${deadline.body.id}/verify`,'lawyer','lawyer-verification-01').send({revisionId:deadline.body.revisionId,decision:'verify',reason:'Revisión independiente',version:1}).expect(200);assert.equal(verified.body.status,'active');
 await api(x,'post',`/deadlines/${deadline.body.id}/transitions`,'assistant','filing-no-evidence-01').send({status:'filed',version:2}).expect(422);
 await api(x,'post',`/deadlines/${deadline.body.id}/transitions`,'assistant','filing-with-evidence1').send({status:'filed',filedAt:'2026-11-04T15:00:00-05:00',receiptReference:'CARGO-TEST',version:2}).expect(200);
 const own=await api(x,'post',`/notices/${notice.body.id}/deadlines`,'lawyer').send({title:'Otro plazo',dueOn:'2026-11-06',basis:'Fuente de prueba',supportVersionId:doc.ver,supportPage:1,responsibleId:x.users.lawyer.id,backupId:x.users.otherLawyer.id}).expect(201);
 await api(x,'post',`/deadlines/${own.body.id}/verify`,'lawyer','self-verification-001').send({revisionId:own.body.revisionId,decision:'verify',reason:'Intento del registrador',version:1}).expect(403);
 }finally{await x.close();}
});
test('CSV import preserves complete draft groups and proposed deadlines without granting access',async()=>{
 const x=await setup();try{
 const header=['clientName','projectCode','projectName','partnerId','leadId','caseTitle','responsibleId','followupId','backupId','dueOn','deadlineTitle'];
 const values=['Cliente importado','IMPORT-001','Proyecto de planilla',x.users.manager.id,x.users.lawyer.id,'Caso importado',x.users.lawyer.id,x.users.assistant.id,x.users.otherLawyer.id,'2026-11-09','Plazo propuesto'];
 const file=Buffer.from(header.join(',')+'\n'+values.join(',')+'\n'),mapping=Object.fromEntries(header.map(k=>[k,k]));
 const upload=await api(x,'post','/imports').send({filename:'cartera.csv',sourceType:'csv',sizeBytes:file.length,sha256:createHash('sha256').update(file).digest('hex'),mapping}).expect(202);
 await x.storage.put(upload.body.upload.fields.key,file,'text/csv');
 await api(x,'post',`/imports/${upload.body.id}/validate`).send({version:1}).expect(200);assert.equal((await x.runtime.worker.runOnce()).status,'completed');
 const checked=await api(x,'get',`/imports/${upload.body.id}`).expect(200);assert.equal(checked.body.validRows,1);assert.equal(checked.body.invalidRows,0);
 await api(x,'post',`/imports/${upload.body.id}/confirm`,'manager','confirm-import-000001').send({projectGroupIds:checked.body.groups.map((g:any)=>g.id),confirmed:true,version:checked.body.version}).expect(200);
 const cases=await x.db.query("SELECT c.* FROM cases c JOIN projects p ON p.id=c.project_id WHERE p.code='IMPORT-001'");assert.equal(cases.rows.length,1);assert.equal(cases.rows[0].status,'draft');
 const grants=await x.db.query('SELECT * FROM case_grants WHERE case_id=$1',[cases.rows[0].id]);assert.equal(grants.rows.length,0);
 const deadlines=await x.db.query('SELECT * FROM deadlines WHERE case_id=$1',[cases.rows[0].id]);assert.equal(deadlines.rows[0].status,'pending_verification');assert.equal(deadlines.rows[0].verified_by,null);
 await api(x,'get',`/cases/${cases.rows[0].id}`,'lawyer').expect(404);
 const repeat=await api(x,'post','/imports').send({filename:'cartera.csv',sourceType:'csv',sizeBytes:file.length,sha256:createHash('sha256').update(file).digest('hex'),mapping}).expect(202);assert.equal(repeat.body.id,upload.body.id);
 }finally{await x.close();}
});
test('OCR worker stores immutable source text and separately reviewed page revisions',async()=>{
 const x=await setup(),fetchOriginal=globalThis.fetch;try{
 const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);
 process.env.OCR_PROCESSOR_URL='https://ocr.example.test';process.env.OCR_PROCESSOR_TOKEN='test-token';
 globalThis.fetch=async()=>new Response(JSON.stringify({engine:'test-engine',engineVersion:'1',pages:[{page:1,text:'Texto original OCR',confidence:.9},{page:2,text:'Segunda página'}]}),{status:200});
 const job=await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'assistant','create-ocr-job-000001').send({language:'es',confirmedSourceVersion:true}).expect(202);
 assert.equal((await x.runtime.worker.runOnce()).status,'completed');
 const result=await api(x,'get',`/ocr-jobs/${job.body.id}`,'assistant').expect(200);assert.equal(result.body.pages.length,2);
 const review=await api(x,'post',`/ocr-jobs/${job.body.id}/review`,'assistant','review-ocr-page-00001').send({sourceVersionId:doc.ver,revision:result.body.revision,pages:[{page:1,text:'Texto corregido'}],reason:'Comparado con la página',confirmedAgainstOriginal:true}).expect(200);assert.equal(review.body.status,'needs_review');assert.equal(review.body.pages[0].rawText,'Texto original OCR');assert.equal(review.body.pages[0].reviewedText,'Texto corregido');
 await api(x,'get',`/ocr-jobs/${job.body.id}`,'client').expect(403);
 const grant=await x.db.query('SELECT id,version FROM case_grants WHERE case_id=$1 AND user_id=$2',[caseId,x.users.assistant.id]);await api(x,'post',`/grants/${grant.rows[0].id}/revoke`,'manager','revoke-ocr-reader-001').send({version:grant.rows[0].version,reason:'Acceso finalizado'}).expect(200);
 await api(x,'get',`/ocr-jobs/${job.body.id}`,'assistant').expect(404);
 }finally{globalThis.fetch=fetchOriginal;delete process.env.OCR_PROCESSOR_URL;delete process.env.OCR_PROCESSOR_TOKEN;await x.close();}
});

// A18 — R18: an assistant registers a notice and proposes a deadline with a support document.
// Only an authorized lawyer who is a different person verifies it: neither the registrar nor a
// second account of the same person can. A notice without a deadline keeps its justification.
test('deadline verification needs another person, not another account of the registrar, and no-deadline notices keep their justification (A18, R18)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);
  const other=await seedCase(x),foreignDoc=await seedDocument(x,other.caseId);
  const deadlineBody=(over={})=>({title:'Contestar demanda',dueOn:'2026-12-20',basis:'Resolución 3',supportVersionId:doc.ver,supportPage:2,responsibleId:x.users.lawyer.id,backupId:x.users.otherLawyer.id,...over});

  // A notice or deadline must rest on an available support document of the same case.
  await api(x,'post',`/cases/${caseId}/notices`,'assistant').send({source:'Casilla electrónica',receivedAt:'2026-12-01T09:00:00-05:00',supportVersionId:foreignDoc.ver,title:'Resolución 3'}).expect(422);
  const notice=(await api(x,'post',`/cases/${caseId}/notices`,'assistant').send({source:'Casilla electrónica',receivedAt:'2026-12-01T09:00:00-05:00',supportVersionId:doc.ver,title:'Resolución 3'}).expect(201)).body;
  assert.equal(notice.registeredBy,x.users.assistant.id);
  assert.equal(notice.supportVersionId,doc.ver);
  assert.equal((await api(x,'post',`/notices/${notice.id}/deadlines`,'assistant').send(deadlineBody({supportVersionId:foreignDoc.ver})).expect(422)).body.code,'INVALID_SUPPORT');
  const proposed=(await api(x,'post',`/notices/${notice.id}/deadlines`,'assistant').send(deadlineBody()).expect(201)).body;
  assert.equal(proposed.status,'pending_verification');

  // The notice cannot be closed while its deadline still awaits verification.
  const noticeVersion=(await x.db.query('SELECT version FROM notices WHERE id=$1',[notice.id])).rows[0].version;
  assert.equal((await api(x,'post',`/notices/${notice.id}/resolve`,'lawyer').send({deadlineIds:[proposed.id],version:noticeVersion}).expect(422)).body.code,'UNRESOLVED_DEADLINES');

  // The registering assistant cannot verify: the profile lacks verification.
  const verify=(over={})=>({revisionId:proposed.revisionId,decision:'verify',reason:'Revisión del soporte',version:proposed.version,...over});
  await api(x,'post',`/deadlines/${proposed.id}/verify`,'assistant','a18-assistant-verify-01').send(verify()).expect(403);

  // A lawyer asks for a second review of a deadline; a second account of the same person cannot verify it.
  const own=(await api(x,'post',`/notices/${notice.id}/deadlines`,'lawyer').send(deadlineBody({title:'Ofrecer pruebas',requestVerification:true})).expect(201)).body;
  const twin=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[twin,x.firm,x.users.lawyer.person_id,'lawyer.twin@example.test','Lawyer twin','lawyer']);
  await initialGrant(x.db,x.users.admin,caseId,twin,maximum.lawyer,'Segunda cuenta de la misma persona');
  const twinRow=asUser((await x.db.query('SELECT * FROM users WHERE id=$1',[twin])).rows[0]);
  const s=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,twinRow,true));x.sessions.twin={cookie:`session=${s.session}; csrf=${s.csrf}`,csrf:s.csrf};
  const ownVerify={revisionId:own.revisionId,decision:'verify',reason:'Autoverificación encubierta',version:own.version};
  assert.equal((await api(x,'post',`/deadlines/${own.id}/verify`,'lawyer','a18-registrar-verify-01').send(ownVerify).expect(403)).body.code,'SELF_VERIFICATION');
  assert.equal((await api(x,'post',`/deadlines/${own.id}/verify`,'twin','a18-twin-account-verify').send(ownVerify).expect(403)).body.code,'SELF_VERIFICATION');
  assert.equal((await x.db.query('SELECT status FROM deadlines WHERE id=$1',[own.id])).rows[0].status,'pending_verification');

  // A different lawyer verifies the assistant's proposal; the verifier is recorded.
  const verified=(await api(x,'post',`/deadlines/${proposed.id}/verify`,'otherLawyer','a18-other-lawyer-verify').send(verify()).expect(200)).body;
  assert.equal(verified.status,'active');
  assert.equal(verified.verifiedBy,x.users.otherLawyer.id);
  assert.equal((await api(x,'post',`/deadlines/${own.id}/verify`,'otherLawyer','a18-other-verify-own-01').send(ownVerify).expect(200)).body.verifiedBy,x.users.otherLawyer.id);

  // A notice that produces no deadline must be justified, and keeps that justification and its review.
  const plain=(await api(x,'post',`/cases/${caseId}/notices`,'assistant').send({source:'Casilla electrónica',receivedAt:'2026-12-02T09:00:00-05:00',supportVersionId:doc.ver,title:'Decreto de mero trámite'}).expect(201)).body;
  const plainVersion=(await x.db.query('SELECT version FROM notices WHERE id=$1',[plain.id])).rows[0].version;
  await api(x,'post',`/notices/${plain.id}/resolve`,'assistant').send({noDeadlineReason:'Decreto sin plazo para la parte',version:plainVersion}).expect(403);
  assert.equal((await api(x,'post',`/notices/${plain.id}/resolve`,'lawyer').send({noDeadlineReason:'  ',version:plainVersion}).expect(422)).body.code,'JUSTIFICATION_REQUIRED');
  const treated=(await api(x,'post',`/notices/${plain.id}/resolve`,'lawyer').send({noDeadlineReason:'Decreto sin plazo para la parte',version:plainVersion}).expect(200)).body;
  assert.equal(treated.status,'treated');
  assert.equal((await x.db.query('SELECT data FROM notices WHERE id=$1',[plain.id])).rows[0].data.noDeadlineReason,'Decreto sin plazo para la parte');
  const review=(await x.db.query("SELECT actor_id,reason FROM audit_events WHERE resource_id=$1 AND action='resolveNotice'",[plain.id])).rows;
  assert.deepEqual(review,[{actor_id:x.users.lawyer.id,reason:'Decreto sin plazo para la parte'}]);
 }finally{await x.close();}
});
