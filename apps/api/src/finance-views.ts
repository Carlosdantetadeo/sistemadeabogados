// Lecturas de finanzas para la web (etapa 3): estado económico de un expediente, resumen del estudio,
// cuotas por cobrar y gastos por aprobar. Solo lectura; las mutaciones siguen en finance.ts y fees.ts.
import {Decimal} from 'decimal.js';
import {Sql,Row,one} from './db.js';
import {User,caseAccess,economic,internal,direction} from './policy.js';
import {requireThat} from './errors.js';
import {pagination} from './paging.js';
import {feeAgreementView,feeInstallmentView,feeReceiptView} from './fees.js';
import {costView,paymentView} from './finance.js';

const day=(v:unknown)=>v instanceof Date?v.toISOString().slice(0,10):v?String(v).slice(0,10):undefined;
const money=(v:unknown)=>new Decimal(String(v??0)).toFixed(2);
/** Fecha civil de hoy en Lima (Perú no tiene horario de verano). */
export const limaToday=()=>new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const directionOnly=(u:User)=>requireThat(direction(u),403,'FORBIDDEN','Solo gerencia ve las finanzas del estudio.');

const INSTALLMENTS=`SELECT i.*,coalesce((SELECT sum(r.amount) FROM fee_receipts r WHERE r.installment_id=i.id AND r.firm_id=i.firm_id),0)::text paid FROM fee_installments i`;
const installmentRow=(i:Row,today:string)=>{
  const open=Decimal.max(new Decimal(i.amount).minus(i.paid),0),due=day(i.due_on);
  return {...feeInstallmentView(i),paid:money(i.paid),balance:open.toFixed(2),overdue:i.status!=='cancelled'&&open.gt(0)&&!!due&&due<today};
};

export class FinanceViews {
 async handle(op:string,sql:Sql,u:User,id:string,_b:Row,q:Row):Promise<any>{
  if(!['getCaseFinance','getFinanceSummary','listReceivables','listCostsToApprove'].includes(op))return undefined;
  internal(u);const today=limaToday();
  if(op==='getCaseFinance'){
    const c=await caseAccess(sql,u,id);await economic(sql,u,c);
    const a=await one(sql,'SELECT * FROM fee_agreements WHERE case_id=$1 AND firm_id=$2',[id,u.firm_id]);
    let fees:Row|undefined;
    if(a){
      const installments=(await sql.query(`${INSTALLMENTS} WHERE i.fee_agreement_id=$1 AND i.firm_id=$2 ORDER BY i.due_on NULLS LAST,i.id`,[a.id,u.firm_id])).rows.map(i=>installmentRow(i,today));
      const receipts=(await sql.query('SELECT r.*,EXISTS(SELECT 1 FROM fee_receipts x WHERE x.reverses_id=r.id) reversed FROM fee_receipts r WHERE r.fee_agreement_id=$1 AND r.firm_id=$2 ORDER BY r.date DESC,r.id',[a.id,u.firm_id])).rows.map(r=>({...feeReceiptView(r),reversed:!!r.reversed}));
      const scheduled=installments.filter(i=>i.status!=='cancelled').reduce((s,i)=>s.plus(String(i.amount)),new Decimal(0)),received=receipts.reduce((s,r)=>s.plus(String(r.amount)),new Decimal(0));
      const overdue=installments.filter(i=>i.overdue).reduce((s,i)=>s.plus(String(i.balance)),new Decimal(0));
      fees={agreement:feeAgreementView(a),installments,receipts,totals:{currency:a.currency,scheduled:scheduled.toFixed(2),received:received.toFixed(2),balance:scheduled.minus(received).toFixed(2),overdue:overdue.toFixed(2)}};
    }
    const costs=(await sql.query(`SELECT currency,
      coalesce(sum(amount) FILTER (WHERE approval='registered'),0)::text to_approve,count(*) FILTER (WHERE approval='registered')::int to_approve_count,
      coalesce(sum(amount) FILTER (WHERE approval='approved' AND billing='pending'),0)::text to_bill,
      coalesce(sum(amount) FILTER (WHERE approval='approved' AND billing='reserved'),0)::text in_billing,
      coalesce(sum(amount) FILTER (WHERE billing='invoiced'),0)::text billed
      FROM costs WHERE case_id=$1 AND firm_id=$2 GROUP BY currency ORDER BY currency`,[id,u.firm_id])).rows
      .map(r=>({currency:r.currency,toApprove:money(r.to_approve),toApproveCount:r.to_approve_count,toBill:money(r.to_bill),inBilling:money(r.in_billing),billed:money(r.billed)}));
    const drafts=(await sql.query("SELECT d.*,(SELECT coalesce(sum(amount),0) FROM billing_lines x WHERE x.draft_id=d.id)::text total,(SELECT count(*) FROM billing_lines x WHERE x.draft_id=d.id)::int line_count FROM billing_drafts d WHERE d.firm_id=$2 AND d.status<>'cancelled' AND EXISTS(SELECT 1 FROM billing_lines l WHERE l.draft_id=d.id AND l.case_id=$1) ORDER BY d.id",[id,u.firm_id])).rows;
    const billing=[];
    for(const d of drafts){
      const inv=await one(sql,'SELECT * FROM invoice_references WHERE draft_id=$1 AND firm_id=$2',[d.id,u.firm_id]);let invoice:Row|undefined;
      if(inv){
        const payments=(await sql.query('SELECT p.*,EXISTS(SELECT 1 FROM payments x WHERE x.reverses_id=p.id) reversed FROM payments p WHERE p.invoice_id=$1 AND p.firm_id=$2 ORDER BY p.date,p.id',[inv.id,u.firm_id])).rows;
        const paid=payments.reduce<Decimal>((s,p)=>s.plus(String(p.amount)),new Decimal(0));
        invoice={id:inv.id,documentType:inv.data.documentType,externalReference:inv.data.externalReference,issuedOn:inv.data.issuedOn,dueOn:inv.data.dueOn,version:inv.version,paid:paid.toFixed(2),balance:new Decimal(d.total).minus(paid).toFixed(2),
          overdue:new Decimal(d.total).minus(paid).gt(0)&&inv.data.dueOn<today,payments:payments.map(p=>({...paymentView(p),reversed:!!p.reversed}))};
      }
      billing.push({id:d.id,projectId:d.project_id,currency:d.currency,status:d.status,version:d.version,total:money(d.total),lineCount:d.line_count,invoice});
    }
    return {caseId:id,...(fees||{}),costs,billing};
  }
  directionOnly(u);
  if(op==='getFinanceSummary'){
    const month=today.slice(0,8)+'01',byCurrency=new Map<string,Record<string,Decimal>>();
    const add=(cur:string,k:string,v:unknown)=>{const m=byCurrency.get(cur)??{receivable:new Decimal(0),overdue:new Decimal(0),collectedMonth:new Decimal(0),costsToBill:new Decimal(0),invoicedOutstanding:new Decimal(0)};m[k]=m[k]!.plus(String(v??0));byCurrency.set(cur,m);};
    const agreements=(await sql.query(`SELECT a.id,a.case_id,a.currency,c.code,c.title,cl.name client_name,
      coalesce((SELECT sum(i.amount) FROM fee_installments i WHERE i.fee_agreement_id=a.id AND i.status<>'cancelled'),0)::text scheduled,
      coalesce((SELECT sum(r.amount) FROM fee_receipts r WHERE r.fee_agreement_id=a.id),0)::text received,
      coalesce((SELECT sum(greatest(i.amount-coalesce((SELECT sum(r.amount) FROM fee_receipts r WHERE r.installment_id=i.id),0),0)) FROM fee_installments i WHERE i.fee_agreement_id=a.id AND i.status<>'cancelled' AND i.due_on<$2::date),0)::text overdue,
      (SELECT min(i.due_on) FROM fee_installments i WHERE i.fee_agreement_id=a.id AND i.status IN ('pending','partial','overdue')) next_due
      FROM fee_agreements a JOIN cases c ON c.id=a.case_id AND c.firm_id=a.firm_id JOIN projects p ON p.id=c.project_id AND p.firm_id=c.firm_id JOIN clients cl ON cl.id=p.client_id AND cl.firm_id=p.firm_id
      WHERE a.firm_id=$1`,[u.firm_id,today])).rows;
    const cases=[];
    for(const r of agreements){
      const balance=new Decimal(r.scheduled).minus(r.received);add(r.currency,'receivable',Decimal.max(balance,0));add(r.currency,'overdue',r.overdue);
      if(balance.gt(0)||new Decimal(r.overdue).gt(0))cases.push({caseId:r.case_id,caseCode:r.code,caseTitle:r.title,clientName:r.client_name,currency:r.currency,scheduled:money(r.scheduled),received:money(r.received),balance:balance.toFixed(2),overdue:money(r.overdue),nextDueOn:day(r.next_due)});
    }
    for(const r of (await sql.query('SELECT currency,sum(amount)::text s FROM fee_receipts WHERE firm_id=$1 AND date>=$2::date GROUP BY currency',[u.firm_id,month])).rows)add(r.currency,'collectedMonth',r.s);
    for(const r of (await sql.query('SELECT currency,sum(amount)::text s FROM payments WHERE firm_id=$1 AND date>=$2::date GROUP BY currency',[u.firm_id,month])).rows)add(r.currency,'collectedMonth',r.s);
    for(const r of (await sql.query("SELECT currency,sum(amount)::text s FROM costs WHERE firm_id=$1 AND approval='approved' AND billing='pending' GROUP BY currency",[u.firm_id])).rows)add(r.currency,'costsToBill',r.s);
    for(const r of (await sql.query('SELECT d.currency,((SELECT coalesce(sum(amount),0) FROM billing_lines l WHERE l.draft_id=d.id)-(SELECT coalesce(sum(amount),0) FROM payments p WHERE p.invoice_id=i.id))::text s FROM invoice_references i JOIN billing_drafts d ON d.id=i.draft_id AND d.firm_id=i.firm_id WHERE i.firm_id=$1',[u.firm_id])).rows)add(r.currency,'invoicedOutstanding',r.s);
    const pending=await one(sql,"SELECT count(*)::int n FROM costs WHERE firm_id=$1 AND approval='registered'",[u.firm_id]);
    cases.sort((x,y)=>new Decimal(y.overdue).cmp(x.overdue)||new Decimal(y.balance).cmp(x.balance));
    return {today,currencies:[...byCurrency.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([currency,m])=>({currency,...Object.fromEntries(Object.entries(m).map(([k,v])=>[k,v.toFixed(2)]))})),costsToApprove:pending.n,cases:cases.slice(0,200)};
  }
  if(op==='listReceivables'){
    const p=pagination(q,u,op+(q.overdue||''));const onlyOverdue=q.overdue==='true';
    const rows=(await sql.query(`SELECT * FROM (${INSTALLMENTS.replace('FROM fee_installments i',`,a.currency,a.case_id,a.version agreement_version,c.code,c.title,cl.name client_name FROM fee_installments i JOIN fee_agreements a ON a.id=i.fee_agreement_id AND a.firm_id=i.firm_id JOIN cases c ON c.id=a.case_id AND c.firm_id=a.firm_id JOIN projects pr ON pr.id=c.project_id AND pr.firm_id=c.firm_id JOIN clients cl ON cl.id=pr.client_id AND cl.firm_id=pr.firm_id`)} WHERE i.firm_id=$1 AND i.status IN ('pending','partial','overdue')) x
      WHERE x.amount>x.paid::numeric${onlyOverdue?' AND x.due_on<$4::date':''} ORDER BY x.due_on NULLS LAST,x.id LIMIT $2 OFFSET $3`,onlyOverdue?[u.firm_id,p.limit+1,p.offset,today]:[u.firm_id,p.limit+1,p.offset])).rows;
    return p.page(rows.map(r=>({...installmentRow(r,today),caseId:r.case_id,caseCode:r.code,caseTitle:r.title,clientName:r.client_name,currency:r.currency,agreementVersion:r.agreement_version})));
  }
  const p=pagination(q,u,op);
  return p.page((await sql.query("SELECT k.*,c.code case_code,c.title case_title FROM costs k JOIN cases c ON c.id=k.case_id AND c.firm_id=k.firm_id WHERE k.firm_id=$1 AND k.approval='registered' ORDER BY coalesce(k.data->>'date','') DESC,k.id LIMIT $2 OFFSET $3",[u.firm_id,p.limit+1,p.offset])).rows.map(costView));
 }
}
