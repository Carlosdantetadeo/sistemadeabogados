import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,api,seedCase,seedDocument} from './support.js';
import {maximum} from '../src/policy.js';
import {initialGrant} from '../src/core.js';

// A15 — R09 R16: X1 belongs to the client of E1 and E3 but only holds permission on E1. The portal
// shows only E1 and its enabled publications; every write is refused by the server; withdrawing a
// publication or the permission cuts the next access.
test('client portal shows only permitted cases and enabled publications, refuses writes, and revocation cuts the next access (A15, R09 R16)',async()=>{
 const x=await setup();try{
  const {caseId:e1,project}=await seedCase(x);
  // E3: case of ANOTHER client of the firm. Since stage 4 a portal account sees the active cases of its own
  // client (membership), so isolation is checked against a different client's case.
  const e3=randomUUID(),otherClient=randomUUID(),otherProject=randomUUID();
  await x.db.query("INSERT INTO clients(id,firm_id,name,type) VALUES($1,$2,'Otro cliente','person')",[otherClient,x.firm]);
  await x.db.query("INSERT INTO projects(id,firm_id,client_id,code,name,status,owner_id,partner_id,lead_id,conflict_status) VALUES($1,$2,$3,$4,'Otro proyecto','active',$5,$6,$7,'clear')",[otherProject,x.firm,otherClient,'PR-'+otherProject,x.users.admin.id,x.users.manager.id,x.users.manager.id]);
  await x.db.query("INSERT INTO cases(id,firm_id,project_id,code,title,type,responsible_id,followup_id,backup_id,data) VALUES($1,$2,$3,$4,'Caso sin permiso','judicial',$5,$6,$7,'{}')",[e3,x.firm,otherProject,'EXP-'+e3,x.users.lawyer.id,x.users.assistant.id,x.users.otherLawyer.id]);
  for(const name of ['lawyer','otherLawyer','assistant'])await initialGrant(x.db,x.users.admin,e3,x.users[name].id,maximum[x.users[name].role],'Equipo de E3');
  const doc1=await seedDocument(x,e1),doc3=await seedDocument(x,e3);

  // Two activities on E1: one published to X1, one kept internal.
  const occurredAt='2026-12-01T10:00:00-05:00';
  const shared=(await api(x,'post',`/cases/${e1}/activities`,'lawyer').send({type:'hearing',title:'Audiencia realizada',description:'Texto para el cliente',occurredAt}).expect(201)).body;
  const hidden=(await api(x,'post',`/cases/${e1}/activities`,'lawyer').send({type:'note',title:'Estrategia interna',description:'No publicar',occurredAt}).expect(201)).body;
  const pubActivity=(await api(x,'post',`/activities/${shared.id}/publications`,'lawyer','a15-publish-activity-01').send({revisionId:shared.revisionId,audienceUserIds:[x.users.client.id],confirmed:true,version:shared.version}).expect(200)).body;
  const docVersion=(await x.db.query('SELECT version FROM documents WHERE id=$1',[doc1.doc])).rows[0].version;
  const pubDoc=(await api(x,'post',`/documents/${doc1.doc}/publications`,'lawyer','a15-publish-document-01').send({documentVersionId:doc1.ver,audienceUserIds:[x.users.client.id],confirmed:true,version:docVersion}).expect(200)).body;
  // Nothing on E3 can be published to X1: the client has no permission there.
  const doc3Version=(await x.db.query('SELECT version FROM documents WHERE id=$1',[doc3.doc])).rows[0].version;
  await api(x,'post',`/documents/${doc3.doc}/publications`,'lawyer','a15-publish-e3-refused').send({documentVersionId:doc3.ver,audienceUserIds:[x.users.client.id],confirmed:true,version:doc3Version}).expect(422);

  // X1 sees E1 only, and through the reduced portal projection.
  const cases=(await api(x,'get','/portal/cases','client').expect(200)).body.items;
  assert.deepEqual(cases.map((c:any)=>c.id),[e1]);
  assert.deepEqual(Object.keys(cases[0]).sort(),['code','contactName','id','publicStatus','publicTitle']);
  await api(x,'get',`/portal/cases/${e1}`,'client').expect(200);
  await api(x,'get',`/portal/cases/${e3}`,'client').expect(404);
  // Internal routes are closed to the client, including the internal view of E1.
  await api(x,'get',`/cases/${e1}/activities`,'client').expect(403);
  await api(x,'get','/cases','client').expect(403);

  // Enabled publications are visible; the internal activity is not exposed anywhere.
  const seen=(await api(x,'get',`/portal/publications/${pubActivity.id}`,'client').expect(200)).body;
  assert.equal(seen.title,'Audiencia realizada');
  assert.equal(seen.publicText,'Texto para el cliente');
  assert.ok(!JSON.stringify(seen).includes('Estrategia interna'));
  assert.equal((await api(x,'get',`/portal/publications/${pubDoc.id}`,'client').expect(200)).body.publishedVersionId,doc1.ver);
  await api(x,'get',`/versions/${doc1.ver}/download`,'client').expect(200);
  await api(x,'get',`/versions/${doc3.ver}/download`,'client').expect(404);

  // Upload, edit, delete, publish and invite are refused by the server.
  const refused=[
   await api(x,'post',`/cases/${e1}/uploads`,'client').send({title:'Escrito',filename:'escrito.pdf',mime:'application/pdf',sizeBytes:100,classification:'operational',economicDeclaration:false}),
   await api(x,'patch',`/activities/${hidden.id}`,'client').send({title:'Editado',reason:'Intento del cliente',version:hidden.version}),
   await api(x,'post',`/cases/${e1}/activities`,'client').send({type:'note',title:'Nota del cliente',description:'Intento',occurredAt}),
   await api(x,'post',`/documents/${doc1.doc}/deletion-requests`,'client').send({reason:'Intento de baja',version:docVersion}),
   await api(x,'post',`/documents/${doc1.doc}/publications`,'client','a15-client-publish-try1').send({documentVersionId:doc1.ver,audienceUserIds:[x.users.client.id],confirmed:true,version:docVersion}),
   await api(x,'post',`/activities/${hidden.id}/publications`,'client','a15-client-publish-try2').send({revisionId:hidden.revisionId,audienceUserIds:[x.users.client.id],confirmed:true,version:hidden.version}),
   await api(x,'post','/users/invitations','client').send({email:'otro@example.test',name:'Otro',role:'client'}),
   await api(x,'post',`/cases/${e1}/grants`,'client','a15-client-grant-try-01').send({userId:x.users.client.id,actions:['read'],validFrom:occurredAt,reason:'Intento',version:1}),
  ];
  assert.deepEqual(refused.map(r=>r.status),refused.map(()=>403));
  assert.equal((await x.db.query('SELECT count(*)::integer n FROM uploads WHERE case_id=$1',[e1])).rows[0].n,0);
  assert.equal((await x.db.query('SELECT count(*)::integer n FROM deletion_requests')).rows[0].n,0);
  assert.equal((await x.db.query('SELECT count(*)::integer n FROM publications')).rows[0].n,2);
  assert.equal((await x.db.query('SELECT version FROM activities WHERE id=$1',[hidden.id])).rows[0].version,hidden.version);

  // Withdrawing a publication cuts the next read of it; the other stays.
  await api(x,'post',`/publications/${pubActivity.id}/revoke`,'lawyer','a15-revoke-activity-pub').send({reason:'Retiro de publicación',version:pubActivity.version}).expect(200);
  await api(x,'get',`/portal/publications/${pubActivity.id}`,'client').expect(404);
  await api(x,'get',`/portal/publications/${pubDoc.id}`,'client').expect(200);

  // Revoking X1's permission on E1 AND its link to the client cuts the case, the remaining publication and the download.
  const grant=(await x.db.query('SELECT id,version FROM case_grants WHERE case_id=$1 AND user_id=$2 AND revoked_at IS NULL',[e1,x.users.client.id])).rows[0];
  await api(x,'post',`/grants/${grant.id}/revoke`,'manager','a15-revoke-client-grant').send({reason:'Retiro del permiso del cliente',version:grant.version}).expect(200);
  assert.equal((await api(x,'get','/portal/cases','client').expect(200)).body.items.length,1); // sigue vinculado al cliente
  const owner=(await x.db.query('SELECT c.id,c.version FROM clients c JOIN projects p ON p.client_id=c.id WHERE p.id=$1',[project])).rows[0];
  await api(x,'post',`/clients/${owner.id}/memberships`,'admin','a15-remove-membership-1').send({userId:x.users.client.id,enabled:false,reason:'Fin del acceso al portal',version:owner.version}).expect(200);
  assert.equal((await api(x,'get','/portal/cases','client').expect(200)).body.items.length,0);
  await api(x,'get',`/portal/cases/${e1}`,'client').expect(404);
  await api(x,'get',`/portal/publications/${pubDoc.id}`,'client').expect(404);
  await api(x,'get',`/versions/${doc1.ver}/download`,'client').expect(404);
 }finally{await x.close();}
});
