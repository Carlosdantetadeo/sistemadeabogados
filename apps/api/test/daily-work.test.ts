import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api,seedCase} from './support.js';
const day=(offset:number)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
test('trabajo diario: actuaciones, tareas y audiencias del expediente, y agenda del personal (R04 R06)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const a=(await api(x,'post','/cases/'+caseId+'/activities','lawyer').send({type:'escrito',title:'Demanda presentada',description:'Se presentó la demanda en mesa de partes.',occurredAt:new Date().toISOString(),nextAction:'Esperar admisión'}).expect(201)).body;
  assert.equal(a.type,'escrito');assert.equal(a.nextAction,'Esperar admisión');
  const a2=(await api(x,'patch','/activities/'+a.id,'lawyer').send({title:'Demanda presentada (corregida)',reason:'Corrección del título',version:a.version}).expect(200)).body;assert.notEqual(a2.revisionId,a.revisionId);
  assert.equal((await api(x,'get','/cases/'+caseId+'/activities','assistant').expect(200)).body.items.length,1);
  const t=(await api(x,'post','/cases/'+caseId+'/tasks','lawyer').send({title:'Preparar anexos',assigneeId:x.users.assistant.id,priority:'high',dueOn:day(-1)}).expect(201)).body;
  assert.equal(t.priority,'high');
  await api(x,'post','/cases/'+caseId+'/tasks','lawyer').send({title:'Llamar al cliente',assigneeId:x.users.lawyer.id,priority:'normal',dueOn:day(2)}).expect(201);
  await api(x,'post','/cases/'+caseId+'/hearings','lawyer').send({title:'Audiencia única',startsAt:day(3)+'T09:30:00-05:00',timezone:'America/Lima'}).expect(201);
  // agenda: tareas vencidas abiertas aparecen; mine filtra lo propio; el cliente no accede
  const all=(await api(x,'get',`/agenda?from=${day(0)}&to=${day(7)}`,'manager').expect(200)).body.items;
  assert.deepEqual(all.map((i:any)=>i.kind),['task','task','hearing']);assert.equal(all[0].overdue,true);assert.equal(all[2].time,'09:30');
  const mine=(await api(x,'get',`/agenda?from=${day(0)}&to=${day(7)}&mine=true`,'assistant').expect(200)).body.items;
  assert.deepEqual(mine.map((i:any)=>i.title),['Preparar anexos','Audiencia única']);
  await api(x,'get','/agenda','client').expect(403);
  await api(x,'get',`/agenda?from=${day(0)}&to=${day(200)}`,'manager').expect(422);
  await api(x,'patch','/tasks/'+t.id,'assistant').send({status:'completed',version:t.version}).expect(200);
  assert.equal((await api(x,'get',`/agenda?from=${day(0)}&to=${day(7)}&mine=true`,'assistant').expect(200)).body.items.length,1);
 } finally {await x.close();}
});
test('plazos para estudio pequeño: notificación y plazo sin soporte ni suplente; quien ejerce lo deja activo; verificación opcional por otra persona (R18)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const n=(await api(x,'post','/cases/'+caseId+'/notices','lawyer').send({source:'SINOE',receivedAt:new Date().toISOString(),title:'Resolución 3: traslado de la demanda'}).expect(201)).body;
  assert.equal(n.title,'Resolución 3: traslado de la demanda');
  const d=(await api(x,'post','/notices/'+n.id+'/deadlines','lawyer').send({title:'Contestar demanda',dueOn:day(10),basis:'Art. 478 CPC: 30 días',responsibleId:x.users.lawyer.id}).expect(201)).body;
  assert.equal(d.status,'active');assert.equal(d.verifiedBy,x.users.lawyer.id);assert.equal(d.backupId,undefined);
  const pend=(await api(x,'post','/notices/'+n.id+'/deadlines','lawyer').send({title:'Ofrecer pruebas',dueOn:day(12),basis:'Mismo plazo',responsibleId:x.users.lawyer.id,requestVerification:true}).expect(201)).body;
  assert.equal(pend.status,'pending_verification');
  const self=await api(x,'post','/deadlines/'+pend.id+'/verify','lawyer','v1-clave-idempotente-001').send({revisionId:pend.revisionId,decision:'verify',reason:'Revisado',version:pend.version}).expect(403);assert.equal(self.body.code,'SELF_VERIFICATION');
  const ok=(await api(x,'post','/deadlines/'+pend.id+'/verify','manager','v2-clave-idempotente-001').send({revisionId:pend.revisionId,decision:'verify',reason:'Revisado contra la resolución',version:pend.version}).expect(200)).body;assert.equal(ok.status,'active');
  // registrado por asistente: queda pendiente de verificación
  const byAssistant=(await api(x,'post','/notices/'+n.id+'/deadlines','assistant').send({title:'Pagar arancel',dueOn:day(5),basis:'Tasa judicial',responsibleId:x.users.lawyer.id}).expect(201)).body;assert.equal(byAssistant.status,'pending_verification');
  const filed=(await api(x,'post','/deadlines/'+d.id+'/transitions','lawyer','f1-clave-idempotente-001').send({status:'filed',filedAt:new Date().toISOString(),version:d.version}).expect(200)).body;assert.equal(filed.status,'filed');
  const agenda=(await api(x,'get',`/agenda?from=${day(0)}&to=${day(30)}`,'manager').expect(200)).body.items;
  assert.deepEqual(agenda.filter((i:any)=>i.kind==='deadline').map((i:any)=>i.title),['Pagar arancel','Ofrecer pruebas']);
 } finally {await x.close();}
});
test('casillas: solo responsable obligatorio, revisión diaria visible en la lista (R19)',async()=>{
 const x=await setup();try{
  const cal=(await api(x,'post','/calendars').send({name:'Lima',timezone:'America/Lima',nonWorkingDates:[],approved:true}).expect(201)).body;
  const m=(await api(x,'post','/mailboxes').send({alias:'SINOE Mónica',holderId:x.users.lawyer.id,responsibleId:x.users.lawyer.id,calendarId:cal.id,checkTime:'09:00',timezone:'America/Lima'}).expect(201)).body;
  assert.equal(m.backupId,undefined);
  await api(x,'post','/mailboxes/'+m.id+'/daily-checks','lawyer','c1-clave-idempotente-001').send({date:day(0),noticeCount:2,confirmed:true}).expect(201);
  await api(x,'post','/mailboxes/'+m.id+'/daily-checks','assistant','c2-clave-idempotente-001').send({date:day(0),noticeCount:0,confirmed:true}).expect(403);
  const list=(await api(x,'get','/mailboxes','lawyer').expect(200)).body.items;assert.equal(list[0].lastCheckOn,day(0));assert.equal(list[0].lastNoticeCount,2);
  assert.equal((await api(x,'get','/mailboxes','assistant').expect(200)).body.items.length,0);
 } finally {await x.close();}
});
