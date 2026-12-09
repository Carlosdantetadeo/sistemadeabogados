import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api,seedCase} from './support.js';
test('casos personales y empresariales: tipo, empresa y materia se validan, filtran y editan (R15, migración 006)',async()=>{
 const x=await setup();try{
 const client=(await api(x,'post','/clients').send({name:'Alejandro García',type:'person'}).expect(201)).body;
 const base={clientId:client.id,partnerId:x.users.manager.id,leadId:x.users.lawyer.id};
 // Sin tipo: queda personal, como los casos creados antes de la migración.
 const personal=(await api(x,'post','/projects').send({...base,name:'Defensa patrimonial',matter:' Civil '}).expect(201)).body;
 assert.equal(personal.kind,'personal');assert.equal(personal.matter,'Civil');assert.equal(personal.companyName,undefined);
 // Empresarial exige empresa; personal no la admite; el tipo se limita a dos valores.
 const missing=await api(x,'post','/projects').send({...base,name:'Contratos',kind:'business'}).expect(422);assert.equal(missing.body.code,'COMPANY_REQUIRED');
 const blank=await api(x,'post','/projects').send({...base,name:'Contratos',kind:'business',companyName:'   '}).expect(422);assert.equal(blank.body.code,'COMPANY_REQUIRED');
 const extra=await api(x,'post','/projects').send({...base,name:'Herencia',kind:'personal',companyName:'Inversiones García S.A.C.'}).expect(422);assert.equal(extra.body.code,'COMPANY_NOT_ALLOWED');
 await api(x,'post','/projects').send({...base,name:'Otro',kind:'mixed'}).expect(400);
 const business=(await api(x,'post','/projects').send({...base,name:'Contratos comerciales',kind:'business',companyName:'Inversiones García S.A.C.',matter:'Comercial'}).expect(201)).body;
 assert.equal(business.kind,'business');assert.equal(business.companyName,'Inversiones García S.A.C.');
 // La base de datos también rechaza un caso empresarial sin empresa aunque se salte la API.
 await assert.rejects(x.db.query("UPDATE projects SET company_name=NULL WHERE id=$1",[business.id]));
 await assert.rejects(x.db.query("UPDATE projects SET kind='personal' WHERE id=$1",[business.id]));
 // Filtro por tipo y búsqueda por empresa o materia.
 const onlyBusiness=await api(x,'get','/projects?kind=business').expect(200);
 assert.deepEqual(onlyBusiness.body.items.map((p:any)=>p.id),[business.id]);assert.equal(onlyBusiness.body.totalAuthorized,1);
 assert.deepEqual((await api(x,'get','/projects?q=Inversiones').expect(200)).body.items.map((p:any)=>p.id),[business.id]);
 assert.deepEqual((await api(x,'get','/projects?q=Civil').expect(200)).body.items.map((p:any)=>p.id),[personal.id]);
 await api(x,'get','/projects?kind=mixed').expect(400);
 // Editar: pasar a empresarial exige empresa; volver a personal la quita; la materia se conserva si no se envía.
 const noCompany=await api(x,'patch','/projects/'+personal.id).send({kind:'business',reason:'Es de su empresa',version:personal.version}).expect(422);assert.equal(noCompany.body.code,'COMPANY_REQUIRED');
 const moved=(await api(x,'patch','/projects/'+personal.id).send({kind:'business',companyName:'García Holding',reason:'Es de su empresa',version:personal.version}).expect(200)).body;
 assert.equal(moved.kind,'business');assert.equal(moved.companyName,'García Holding');assert.equal(moved.matter,'Civil');
 const back=(await api(x,'patch','/projects/'+personal.id).send({kind:'personal',reason:'Corrección',version:moved.version}).expect(200)).body;
 assert.equal(back.kind,'personal');assert.equal(back.companyName,undefined);assert.equal(back.matter,'Civil');
 const renamed=(await api(x,'patch','/projects/'+business.id).send({companyName:'Inversiones García SAC',reason:'Razón social',version:business.version}).expect(200)).body;
 assert.equal(renamed.companyName,'Inversiones García SAC');assert.equal(renamed.kind,'business');
 } finally {await x.close();}
});
test('la cuota «hito procesal» se registra sin segunda aprobación; el bono de éxito sigue exigiéndola (R23, migración 006)',async()=>{
 const x=await setup();try{
 const {caseId}=await seedCase(x,true);
 const agreement=(await api(x,'post',`/cases/${caseId}/fee-agreement`,'manager','kind-fee-agreement-0001').send({currency:'PEN',fixedAmount:'12000.00'}).expect(201)).body;
 const hito=(await api(x,'post',`/fee-agreements/${agreement.id}/installments`,'manager','kind-hito-installment-01').send({kind:'hito',dueOn:'2026-10-29',amount:'3500.00',notes:'Primer hito procesal'}).expect(201)).body;
 assert.equal(hito.kind,'hito');
 const approval=await api(x,'post',`/installments/${hito.id}/approvals`,'admin','kind-hito-approval-0001').send({decision:'approve',reason:'Revisión del hito',version:hito.version}).expect(422);
 assert.equal(approval.body.code,'NOT_SUCCESS_FEE');
 await api(x,'post',`/fee-agreements/${agreement.id}/installments`,'manager','kind-bad-installment-01').send({kind:'milestone',amount:'1.00'}).expect(400);
 await assert.rejects(x.db.query("UPDATE fee_installments SET kind='desconocido' WHERE id=$1",[hito.id]));
 } finally {await x.close();}
});
