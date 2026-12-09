import {randomUUID} from 'node:crypto';
import {Decimal} from 'decimal.js';
import {Sql,Row,one} from './db.js';
import {User,caseAccess,economic,audit,version,internal} from './policy.js';
import {missing,requireThat} from './errors.js';
export const feeAgreementView=(a:Row)=>({id:a.id,caseId:a.case_id,currency:a.currency,fixedAmount:a.fixed_amount?new Decimal(a.fixed_amount).toFixed(2):undefined,successCondition:a.success_condition||undefined,successPercentage:a.success_percentage?new Decimal(a.success_percentage).toString():undefined,status:a.status,createdBy:a.created_by,version:a.version});
export const feeInstallmentView=(i:Row)=>({id:i.id,feeAgreementId:i.fee_agreement_id,kind:i.kind,dueOn:i.due_on instanceof Date?i.due_on.toISOString().slice(0,10):i.due_on||undefined,amount:new Decimal(i.amount).toFixed(2),status:i.status,notes:i.notes||undefined,registeredBy:i.registered_by,approvedBy:i.approved_by||undefined,version:i.version});
export const feeReceiptView=(r:Row)=>({id:r.id,feeAgreementId:r.fee_agreement_id,installmentId:r.installment_id||undefined,amount:new Decimal(r.amount).toFixed(2),currency:r.currency,date:r.date instanceof Date?r.date.toISOString().slice(0,10):r.date,reference:r.reference,registeredBy:r.registered_by,reversesId:r.reverses_id||undefined});
async function installmentBalance(sql:Sql,firmId:string,installmentId:string){
 const paid=await one(sql,'SELECT coalesce(sum(amount),0)::text total FROM fee_receipts WHERE installment_id=$1 AND firm_id=$2',[installmentId,firmId]);
 const installment=await one(sql,'SELECT amount FROM fee_installments WHERE id=$1 AND firm_id=$2',[installmentId,firmId]);
 const total=new Decimal(paid.total);
 return total.gte(installment.amount)?'paid':total.gt(0)?'partial':'pending';
}
export class Fees {
 async agreement(sql:Sql,u:User,caseId:string,lock=false){const row=await one(sql,`SELECT * FROM fee_agreements WHERE case_id=$1 AND firm_id=$2${lock?' FOR UPDATE':''}`,[caseId,u.firm_id]);if(!row)throw missing();const c=await caseAccess(sql,u,row.case_id);await economic(sql,u,c);return row;}
 async agreementById(sql:Sql,u:User,id:string,lock=false){const row=await one(sql,`SELECT * FROM fee_agreements WHERE id=$1 AND firm_id=$2${lock?' FOR UPDATE':''}`,[id,u.firm_id]);if(!row)throw missing();const c=await caseAccess(sql,u,row.case_id);await economic(sql,u,c);return row;}
 async installment(sql:Sql,u:User,id:string,lock=false){const row=await one(sql,`SELECT * FROM fee_installments WHERE id=$1 AND firm_id=$2${lock?' FOR UPDATE':''}`,[id,u.firm_id]);if(!row)throw missing();const agreement=await this.agreementById(sql,u,row.fee_agreement_id);return {row,agreement};}
 async handle(op:string,sql:Sql,u:User,id:string,b:Row,q:Row):Promise<any>{
  if(!['getFeeAgreement','createFeeAgreement','createFeeInstallment','approveFeeInstallment','createFeeReceipt','reverseFeeReceipt'].includes(op))return undefined;
  internal(u);
  if(op==='getFeeAgreement'||op==='createFeeAgreement'){
    const c=await caseAccess(sql,u,id);await economic(sql,u,c);
    const existing=await one(sql,'SELECT * FROM fee_agreements WHERE case_id=$1 AND firm_id=$2',[id,u.firm_id]);
    if(op==='getFeeAgreement'){if(!existing)throw missing();return feeAgreementView(existing);}
    requireThat(!existing,409,'ALREADY_AGREED','El expediente ya tiene un honorario pactado.');
    const percentage=b.successPercentage!=null?new Decimal(b.successPercentage):null;requireThat(!percentage||percentage.gt(0),422,'INVALID_AMOUNT','Porcentaje de éxito no válido.');
    const fixed=b.fixedAmount!=null?new Decimal(b.fixedAmount):null;requireThat(!fixed||fixed.gt(0),422,'INVALID_AMOUNT','Monto fijo no válido.');
    const aid=randomUUID();await sql.query('INSERT INTO fee_agreements(id,firm_id,case_id,currency,fixed_amount,success_condition,success_percentage,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[aid,u.firm_id,id,b.currency,fixed?fixed.toFixed(2):null,b.successCondition||null,percentage?percentage.toFixed(4):null,'agreed',u.id]);
    await audit(sql,u,aid,op,id,undefined,undefined,{currency:b.currency},true);return feeAgreementView(await one(sql,'SELECT * FROM fee_agreements WHERE id=$1 AND firm_id=$2',[aid,u.firm_id]));
  }
  if(op==='createFeeInstallment'){
    const agreement=await this.agreementById(sql,u,id);const amount=new Decimal(b.amount);requireThat(amount.gt(0),422,'INVALID_AMOUNT','Importe no válido.');
    requireThat(['anticipo','cuota','hito','bono_exito','otro'].includes(b.kind),422,'INVALID_KIND','Tipo de cuota no válido.');
    const fid=randomUUID();await sql.query('INSERT INTO fee_installments(id,firm_id,fee_agreement_id,kind,due_on,amount,notes,registered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[fid,u.firm_id,agreement.id,b.kind,b.dueOn||null,amount.toFixed(2),b.notes||null,u.id]);
    await audit(sql,u,fid,op,agreement.case_id,undefined,undefined,{amount:amount.toFixed(2),kind:b.kind},true);return feeInstallmentView(await one(sql,'SELECT * FROM fee_installments WHERE id=$1 AND firm_id=$2',[fid,u.firm_id]));
  }
  if(op==='approveFeeInstallment'){
    const {row,agreement}=await this.installment(sql,u,id);version(row,b);
    requireThat(row.kind==='bono_exito',422,'NOT_SUCCESS_FEE','Solo el bono de éxito exige una segunda aprobación.');
    requireThat(!row.approved_by&&row.status==='pending',409,'NOT_REVIEWABLE','La cuota ya fue revisada.');
    const registrar=await one(sql,'SELECT person_id FROM users WHERE id=$1',[row.registered_by]);requireThat(registrar.person_id!==u.person_id,403,'SELF_APPROVAL','No puedes aprobar tu propio registro.');
    requireThat(b.decision==='approve'||b.decision==='reject',422,'INVALID_DECISION','Decisión no válida.');
    if(b.decision==='approve')await sql.query('UPDATE fee_installments SET approved_by=$1,version=version+1 WHERE id=$2 AND firm_id=$3',[u.id,id,u.firm_id]);
    else await sql.query("UPDATE fee_installments SET status='cancelled',version=version+1 WHERE id=$1 AND firm_id=$2",[id,u.firm_id]);
    await audit(sql,u,id,op,agreement.case_id,b.reason,{status:row.status},undefined,true);return feeInstallmentView(await one(sql,'SELECT * FROM fee_installments WHERE id=$1 AND firm_id=$2',[id,u.firm_id]));
  }
  if(op==='createFeeReceipt'){
    const agreement=await this.agreementById(sql,u,id,true);version(agreement,b);
    let installment:Row|undefined;
    if(b.installmentId){installment=await one(sql,'SELECT * FROM fee_installments WHERE id=$1 AND fee_agreement_id=$2 AND firm_id=$3',[b.installmentId,id,u.firm_id]);requireThat(installment,422,'INVALID_INSTALLMENT','La cuota no pertenece a este honorario.');}
    const amount=new Decimal(b.amount);requireThat(amount.gt(0)&&b.currency===agreement.currency,422,'INVALID_AMOUNT','Revisa moneda e importe.');
    const rid=randomUUID();await sql.query('INSERT INTO fee_receipts(id,firm_id,fee_agreement_id,installment_id,amount,currency,date,reference,registered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[rid,u.firm_id,id,b.installmentId||null,amount.toFixed(2),b.currency,b.date,b.reference,u.id]);
    await sql.query('UPDATE fee_agreements SET version=version+1 WHERE id=$1 AND firm_id=$2',[id,u.firm_id]);
    if(installment)await sql.query('UPDATE fee_installments SET status=$1,version=version+1 WHERE id=$2 AND firm_id=$3',[await installmentBalance(sql,u.firm_id,installment.id),installment.id,u.firm_id]);
    await audit(sql,u,rid,op,agreement.case_id,undefined,undefined,{amount:amount.toFixed(2)},true);return feeReceiptView(await one(sql,'SELECT * FROM fee_receipts WHERE id=$1 AND firm_id=$2',[rid,u.firm_id]));
  }
  if(op==='reverseFeeReceipt'){
    const original=await one(sql,'SELECT * FROM fee_receipts WHERE id=$1 AND firm_id=$2',[id,u.firm_id]);if(!original)throw missing();
    const agreement=await this.agreementById(sql,u,original.fee_agreement_id,true);version(agreement,b);
    requireThat(!original.reverses_id,409,'INVALID_REVERSAL','No se revierte una reversión.');
    requireThat(!await one(sql,'SELECT 1 FROM fee_receipts WHERE reverses_id=$1 AND firm_id=$2',[id,u.firm_id]),409,'ALREADY_REVERSED','El recibo ya fue revertido.');
    const rid=randomUUID();const amount=new Decimal(original.amount).negated();
    await sql.query('INSERT INTO fee_receipts(id,firm_id,fee_agreement_id,installment_id,amount,currency,date,reference,reverses_id,registered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[rid,u.firm_id,agreement.id,original.installment_id,amount.toFixed(2),original.currency,new Date().toISOString().slice(0,10),'Reversión: '+b.reason,id,u.id]);
    await sql.query('UPDATE fee_agreements SET version=version+1 WHERE id=$1 AND firm_id=$2',[agreement.id,u.firm_id]);
    if(original.installment_id)await sql.query('UPDATE fee_installments SET status=$1,version=version+1 WHERE id=$2 AND firm_id=$3',[await installmentBalance(sql,u.firm_id,original.installment_id),original.installment_id,u.firm_id]);
    await audit(sql,u,rid,op,agreement.case_id,b.reason,undefined,{amount:amount.toFixed(2)},true);return feeReceiptView(await one(sql,'SELECT * FROM fee_receipts WHERE id=$1 AND firm_id=$2',[rid,u.firm_id]));
  }
 }
}
