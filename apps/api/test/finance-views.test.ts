import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api,seedCase} from './support.js';
import {limaToday} from '../src/finance-views.js';

const plus=(d:string,n:number)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
test('finanzas para la web: estado del expediente, resumen del estudio y cuotas por cobrar',async()=>{
 const x=await setup();try{
  const {caseId,project}=await seedCase(x,false);const today=limaToday();let k=0;const key=()=>`finance-views-${String(++k).padStart(6,'0')}`;
  // Sin honorario pactado: el estado responde vacío.
  const empty=await api(x,'get',`/cases/${caseId}/finance`,'manager').expect(200);assert.equal(empty.body.agreement,undefined);assert.deepEqual(empty.body.costs,[]);
  const a=(await api(x,'post',`/cases/${caseId}/fee-agreement`,'manager',key()).send({currency:'PEN',fixedAmount:'3000.00',successCondition:'Sentencia favorable',successPercentage:'10'}).expect(201)).body;
  const inst=async(kind:string,amount:string,dueOn:string)=>(await api(x,'post',`/fee-agreements/${a.id}/installments`,'manager',key()).send({kind,amount,dueOn}).expect(201)).body;
  const anticipo=await inst('anticipo','1000.00',plus(today,-30)),cuota=await inst('cuota','1000.00',plus(today,-3));await inst('hito','1000.00',plus(today,20));
  // Bono de éxito: queda pactado al registrarlo, sin segunda aprobación.
  const bono=await inst('bono_exito','500.00',plus(today,60));assert.equal(bono.status,'pending');
  let v=a.version;const pay=async(installmentId:string,amount:string)=>{const r=(await api(x,'post',`/fee-agreements/${a.id}/receipts`,'manager',key()).send({installmentId,amount,currency:'PEN',date:today,reference:'Transferencia',version:v}).expect(201)).body;v++;return r;};
  await pay(anticipo.id,'1000.00');const wrong=await pay(cuota.id,'400.00');
  await api(x,'post',`/receipts/${wrong.id}/reversals`,'manager',key()).send({reason:'Monto equivocado',version:v}).expect(200);v++;
  await pay(cuota.id,'300.00');
  const fin=(await api(x,'get',`/cases/${caseId}/finance`,'manager').expect(200)).body;
  assert.deepEqual(fin.totals,{currency:'PEN',scheduled:'3500.00',received:'1300.00',balance:'2200.00',overdue:'700.00'});
  const c=fin.installments.find((i:any)=>i.id===cuota.id);assert.equal(c.paid,'300.00');assert.equal(c.balance,'700.00');assert.equal(c.overdue,true);assert.equal(c.status,'partial');
  assert.equal(fin.installments.find((i:any)=>i.id===anticipo.id).overdue,false);
  assert.equal(fin.receipts.find((r:any)=>r.id===wrong.id).reversed,true);
  // Gastos: uno de gerencia (aprobado) y otro de un abogado (por aprobar); cobro de gastos con comprobante y abono.
  const body={description:'Tasa judicial',category:'court_fees',date:today,currency:'PEN',quantity:'1',unitPrice:'80.00',reimbursable:true};
  const cost=(await api(x,'post',`/cases/${caseId}/costs`,'manager',key()).send(body).expect(201)).body;
  await api(x,'post',`/cases/${caseId}/costs`,'lawyer',key()).send({...body,description:'Copias',unitPrice:'15.50'}).expect(201);
  const draft=(await api(x,'post',`/projects/${project}/billing-drafts`,'manager',key()).send({costIds:[cost.id],currency:'PEN'}).expect(201)).body;
  const inv=(await api(x,'post',`/billing-drafts/${draft.id}/confirm`,'manager',key()).send({documentType:'Recibo',externalReference:'R-001',issuedOn:today,dueOn:plus(today,15),version:draft.version}).expect(200)).body;
  await api(x,'post',`/invoices/${inv.invoiceId}/payments`,'manager',key()).send({amount:'50.00',currency:'PEN',date:today,reference:'Yape',version:1}).expect(201);
  const fin2=(await api(x,'get',`/cases/${caseId}/finance`,'manager').expect(200)).body;
  assert.deepEqual(fin2.costs,[{currency:'PEN',toApprove:'15.50',toApproveCount:1,toBill:'0.00',inBilling:'0.00',billed:'80.00'}]);
  assert.equal(fin2.billing.length,1);assert.equal(fin2.billing[0].total,'80.00');assert.equal(fin2.billing[0].invoice.paid,'50.00');assert.equal(fin2.billing[0].invoice.balance,'30.00');assert.equal(fin2.billing[0].invoice.externalReference,'R-001');
  // Resumen del estudio.
  const sum=(await api(x,'get','/finance/summary','manager').expect(200)).body;
  assert.deepEqual(sum.currencies,[{currency:'PEN',receivable:'2200.00',overdue:'700.00',collectedMonth:'1350.00',costsToBill:'0.00',invoicedOutstanding:'30.00'}]);
  assert.equal(sum.costsToApprove,1);assert.equal(sum.cases.length,1);assert.equal(sum.cases[0].balance,'2200.00');assert.equal(sum.cases[0].nextDueOn,plus(today,-3));
  // Cuotas por cobrar: todas con saldo, o solo las vencidas.
  const open=(await api(x,'get','/finance/receivables','manager').expect(200)).body.items;assert.equal(open.length,3);assert.equal(open[0].id,cuota.id);assert.equal(open[0].agreementVersion,v);
  const late=(await api(x,'get','/finance/receivables?overdue=true','manager').expect(200)).body.items;assert.deepEqual(late.map((i:any)=>i.id),[cuota.id]);
  for(const path of ['/finance/summary','/finance/receivables'])await api(x,'get',path,'lawyer').expect(403);
 }finally{await x.close();}
});
