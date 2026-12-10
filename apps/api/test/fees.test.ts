import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,api,seedCase} from './support.js';
import {initialGrant} from '../src/core.js';
import {maximum} from '../src/policy.js';
test('fee agreement is pacted per case, bono de éxito needs a second approval, and receipts reverse instead of edit (R23)',async()=>{
 const x=await setup();try{
 const {project,caseId}=await seedCase(x,true);
 const create=await api(x,'post',`/cases/${caseId}/fee-agreement`,'manager','create-fee-agreement-0001').send({currency:'PEN',fixedAmount:'5000.00',successCondition:'20% del monto recuperado en sentencia favorable'}).expect(201);
 assert.equal(create.body.fixedAmount,'5000.00');assert.equal(create.body.status,'agreed');
 const replay=await api(x,'post',`/cases/${caseId}/fee-agreement`,'manager','create-fee-agreement-0001').send({currency:'PEN',fixedAmount:'5000.00',successCondition:'20% del monto recuperado en sentencia favorable'}).expect(201);
 assert.equal(replay.body.id,create.body.id);
 await api(x,'post',`/cases/${caseId}/fee-agreement`,'manager','second-agreement-attempt01').send({currency:'PEN',fixedAmount:'1.00'}).expect(409);

 // A41 — a different case of the same client keeps its own, independent fee agreement
 const otherCase=randomUUID();
 await x.db.query("INSERT INTO cases(id,firm_id,project_id,code,title,type,responsible_id,followup_id,backup_id,data) VALUES($1,$2,$3,$4,'Otro caso','judicial',$5,$6,$7,'{}')",[otherCase,x.firm,project,'EXP-'+otherCase,x.users.lawyer.id,x.users.assistant.id,x.users.otherLawyer.id]);
 for(const name of ['manager','admin'])await initialGrant(x.db,x.users.admin,otherCase,x.users[name].id,maximum[x.users[name].role],'Acceso económico de prueba');
 const otherAgreement=await api(x,'post',`/cases/${otherCase}/fee-agreement`,'manager','create-fee-agreement-other01').send({currency:'USD',fixedAmount:'900.00'}).expect(201);
 assert.notEqual(otherAgreement.body.id,create.body.id);
 const unaffected=await api(x,'get',`/cases/${caseId}/fee-agreement`,'manager').expect(200);
 assert.equal(unaffected.body.fixedAmount,'5000.00');assert.equal(unaffected.body.currency,'PEN');
 for(const actor of ['lawyer','assistant','client'])await api(x,'get',`/cases/${caseId}/fee-agreement`,actor).expect(403);

 // A42 — an advance receipt is registered before any installment or invoice exists
 const agreementId=create.body.id;
 const advance=await api(x,'post',`/fee-agreements/${agreementId}/receipts`,'manager','advance-receipt-00001').send({amount:'1000.00',currency:'PEN',date:'2026-11-05',reference:'Anticipo inicial',version:unaffected.body.version}).expect(201);
 assert.equal(advance.body.amount,'1000.00');assert.equal(advance.body.feeAgreementId,agreementId);assert.equal(advance.body.installmentId,undefined);

 // A43 — the success bonus amount is set by whoever registers it, and needs a distinct economic approver
 const bonus=await api(x,'post',`/fee-agreements/${agreementId}/installments`,'manager','bonus-installment-00001').send({kind:'bono_exito',amount:'800.00',notes:'20% de lo recuperado en sentencia'}).expect(201);
 await api(x,'post',`/installments/${bonus.body.id}/approvals`,'manager','self-approve-bonus-00001').send({decision:'approve',reason:'Autoaprobación',version:1}).expect(403);
 const approved=await api(x,'post',`/installments/${bonus.body.id}/approvals`,'admin','independent-approve-bonus01').send({decision:'approve',reason:'Revisión independiente del bono',version:1}).expect(200);
 assert.equal(approved.body.approvedBy,x.users.admin.id);

 const rejectable=await api(x,'post',`/fee-agreements/${agreementId}/installments`,'manager','bonus-installment-00002').send({kind:'bono_exito',amount:'300.00'}).expect(201);
 await api(x,'post',`/installments/${rejectable.body.id}/approvals`,'admin','reject-missing-reason001').send({decision:'reject',version:1}).expect(400);
 const rejected=await api(x,'post',`/installments/${rejectable.body.id}/approvals`,'admin','reject-bonus-00001').send({decision:'reject',reason:'Monto no sustentado por el resultado',version:1}).expect(200);
 assert.equal(rejected.body.status,'cancelled');
 const history=await x.db.query('SELECT * FROM fee_installments WHERE id=$1',[rejectable.body.id]);assert.equal(history.rows.length,1);

 // A44 — correcting a receipt reverses it; there is no edit route, and the original is never touched
 await api(x,'patch',`/receipts/${advance.body.id}`).expect(404);
 const beforeReversal=await api(x,'get',`/cases/${caseId}/fee-agreement`,'manager').expect(200);
 const reversal=await api(x,'post',`/receipts/${advance.body.id}/reversals`,'manager','reverse-advance-00001').send({reason:'Monto registrado por error',version:beforeReversal.body.version}).expect(200);
 assert.equal(reversal.body.amount,'-1000.00');assert.equal(reversal.body.reversesId,advance.body.id);
 const afterReversal=await api(x,'get',`/cases/${caseId}/fee-agreement`,'manager').expect(200);
 const repeatReversal=await api(x,'post',`/receipts/${advance.body.id}/reversals`,'manager','reverse-advance-00002').send({reason:'Intento repetido',version:afterReversal.body.version}).expect(409);
 assert.equal(repeatReversal.body.code,'ALREADY_REVERSED');
 const original=await x.db.query('SELECT amount FROM fee_receipts WHERE id=$1',[advance.body.id]);assert.equal(original.rows[0].amount,'1000.00');
 const balance=await x.db.query('SELECT coalesce(sum(amount),0)::text total FROM fee_receipts WHERE fee_agreement_id=$1',[agreementId]);assert.equal(Number(balance.rows[0].total),0);

 // Receipts never mix currencies with the agreement they belong to
 await api(x,'post',`/fee-agreements/${agreementId}/receipts`,'manager','mismatched-currency-0001').send({amount:'10.00',currency:'USD',date:'2026-11-05',reference:'Moneda distinta',version:afterReversal.body.version}).expect(422);
 }finally{await x.close();}
});
test('a revoked economic grant blocks a replayed idempotent fee mutation',async()=>{
 const x=await setup();try{
 const {project,caseId}=await seedCase(x,true);
 // Un abogado solo maneja honorarios con acceso económico explícito al proyecto.
 await api(x,'post',`/cases/${caseId}/fee-agreement`,'lawyer','lawyer-without-grant-001').send({currency:'PEN',fixedAmount:'500.00'}).expect(403);
 await x.db.query('INSERT INTO project_grants(id,firm_id,project_id,user_id,economic) VALUES(gen_random_uuid(),$1,$2,$3,true) ON CONFLICT(project_id,user_id) DO UPDATE SET economic=true',[x.firm,project,x.users.lawyer.id]);
 const create=await api(x,'post',`/cases/${caseId}/fee-agreement`,'lawyer','revocable-fee-agreement01').send({currency:'PEN',fixedAmount:'500.00'}).expect(201);
 await x.db.query('DELETE FROM project_grants WHERE firm_id=$1 AND project_id=$2 AND user_id=$3',[x.firm,project,x.users.lawyer.id]);
 await api(x,'post',`/cases/${caseId}/fee-agreement`,'lawyer','revocable-fee-agreement01').send({currency:'PEN',fixedAmount:'500.00'}).expect(403);
 assert.equal(create.body.currency,'PEN');
 }finally{await x.close();}
});
