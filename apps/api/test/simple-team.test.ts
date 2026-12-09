import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api} from './support.js';
test('estudio pequeño: socio opcional, dirección puede liderar y ser responsable, expediente solo con responsable (R03 R15 R17)',async()=>{
 const x=await setup();try{
  const client=(await api(x,'post','/clients').send({name:'Rosa Pérez',type:'person'}).expect(201)).body;
  // una sola persona: gerencia crea, es socia por defecto, lidera y es responsable
  const p=(await api(x,'post','/projects').send({clientId:client.id,name:'Divorcio',kind:'personal',leadId:x.users.manager.id}).expect(201)).body;
  assert.equal(p.partnerId,x.users.manager.id);assert.equal(p.leadId,x.users.manager.id);
  await x.db.query("UPDATE projects SET status='active',conflict_status='clear' WHERE id=$1",[p.id]);
  const c=(await api(x,'post','/cases').send({projectId:p.id,title:'Demanda',type:'judicial',responsibleId:x.users.manager.id,openedOn:'2026-12-09'}).expect(201)).body;
  assert.equal(c.responsibleId,x.users.manager.id);assert.equal(c.followupId,undefined);assert.equal(c.backupId,undefined);
  await api(x,'patch','/cases/'+c.id).send({stage:'Postulatoria',reason:'Avance del caso',version:c.version}).expect(200);
  // seguimiento y suplente, si se indican, distintos
  const dup=await api(x,'post','/cases').send({projectId:p.id,title:'Otro',type:'judicial',responsibleId:x.users.manager.id,followupId:x.users.assistant.id,backupId:x.users.assistant.id,openedOn:'2026-12-09'}).expect(422);
  assert.equal(dup.body.code,'INVALID_TEAM');
  // un cliente no puede ser responsable
  await api(x,'post','/cases').send({projectId:p.id,title:'Otro',type:'judicial',responsibleId:x.users.client.id,openedOn:'2026-12-09'}).expect(422);
 } finally {await x.close();}
});
test('el abogado líder trabaja todos los expedientes de su caso sin permisos individuales, sin economía ni gestión de accesos (R16 R17)',async()=>{
 const x=await setup();try{
  const client=(await api(x,'post','/clients').send({name:'Comercial Andina',type:'company'}).expect(201)).body;
  const p=(await api(x,'post','/projects').send({clientId:client.id,name:'Cobranzas',kind:'personal',leadId:x.users.otherLawyer.id}).expect(201)).body;
  await x.db.query("UPDATE projects SET status='active',conflict_status='clear' WHERE id=$1",[p.id]);
  const c=(await api(x,'post','/cases').send({projectId:p.id,title:'Factura 001',type:'extrajudicial',responsibleId:x.users.lawyer.id,openedOn:'2026-12-09'}).expect(201)).body;
  // el líder (otherLawyer) no está en el equipo ni tiene concesión, pero lo ve, lo lista y lo edita
  await api(x,'get','/cases/'+c.id,'otherLawyer').expect(200);
  assert.ok((await api(x,'get','/cases','otherLawyer').expect(200)).body.items.some((i:any)=>i.id===c.id));
  await api(x,'patch','/cases/'+c.id,'otherLawyer').send({nextAction:'Enviar carta notarial',reason:'Plan de cobro',version:c.version}).expect(200);
  // no gestiona accesos
  await api(x,'get','/cases/'+c.id+'/grants','otherLawyer').expect(403);
  // otro abogado sin relación no lo ve; el asistente tampoco
  await api(x,'get','/cases/'+c.id,'assistant').expect(404);
  // al cambiar el líder, el anterior deja de verlo
  const fresh=(await api(x,'get','/projects/'+p.id).expect(200)).body;
  await api(x,'patch','/projects/'+p.id).send({leadId:x.users.lawyer.id,reason:'Reasignación',version:fresh.version}).expect(200);
  await api(x,'get','/cases/'+c.id,'otherLawyer').expect(404);
 } finally {await x.close();}
});
test('estado del caso sin fricción: revisión sin coincidencias y cambios de estado sin motivo; coincidencia resuelta exige explicación (R02 R15)',async()=>{
 const x=await setup();try{
  const client=(await api(x,'post','/clients').send({name:'Luis Rojas',type:'person'}).expect(201)).body;
  let p=(await api(x,'post','/projects').send({clientId:client.id,name:'Alimentos',kind:'personal',leadId:x.users.lawyer.id}).expect(201)).body;
  const bad=await api(x,'post','/projects/'+p.id+'/conflict-reviews').send({result:'resolved',version:p.version}).expect(422);assert.equal(bad.body.code,'REASON_REQUIRED');
  await api(x,'post','/projects/'+p.id+'/conflict-reviews').send({result:'clear',version:p.version}).expect(201);
  p=(await api(x,'get','/projects/'+p.id).expect(200)).body;
  p=(await api(x,'patch','/projects/'+p.id).send({status:'active',version:p.version}).expect(200)).body;assert.equal(p.status,'active');
  p=(await api(x,'patch','/projects/'+p.id).send({status:'suspended',version:p.version}).expect(200)).body;assert.equal(p.status,'suspended');
  const review=await x.db.query('SELECT reason FROM conflict_reviews WHERE project_id=$1',[p.id]);assert.equal(review.rows[0].reason,'Sin coincidencias');
 } finally {await x.close();}
});
