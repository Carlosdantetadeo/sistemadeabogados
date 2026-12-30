// Herramientas del agente del propietario (D10). Todas son de SOLO LECTURA y corren con la cuenta de quien pregunta.
// - Las de expedientes, agenda y casos son las mismas del conector MCP (mismos permisos y vistas).
// - Las del propietario (finanzas, cartera y carga del equipo) usan las mismas lecturas que las pantallas de Finanzas:
//   el agente no tiene cálculos propios, así que las cifras coinciden con la app.
// Cada herramienta puede devolver una «tarjeta» con cifras ya formateadas: la pantalla muestra esas cifras, no las que
// escriba el modelo.
import {Decimal} from 'decimal.js';
import type {Sql,Row} from './db.js';
import {one} from './db.js';
import {User,direction} from './policy.js';
import {requireThat} from './errors.js';
import {limaToday} from './finance-views.js';
import type {Runtime} from './runtime.js';

export type Cifra={label:string;valor:string;alerta?:boolean};
export type Tarjeta={titulo:string;cifras:Cifra[]};
export type AgentTool={name:string;description:string;inputSchema:Row;run:(sql:Sql,u:User,a:Row)=>Promise<{result:unknown;caseId?:string;tarjeta?:Tarjeta;economic?:boolean}>};

/** Herramientas del MCP que también usa el agente (el lector de la CEJ no: no es una consulta del CRM). */
const FROM_MCP=['buscar_expedientes','resumen_expediente','ver_expediente','listar_actuaciones','listar_plazos','listar_tareas','listar_audiencias','listar_documentos','ver_agenda','buscar_casos'];

const SYMBOL:Record<string,string>={PEN:'S/',USD:'US$',EUR:'€'};
const NUMBER=new Intl.NumberFormat('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
/** «S/ 12,500.00»: el mismo formato que la pantalla de Finanzas. */
export const money=(currency:string,v:unknown)=>`${SYMBOL[currency]||currency} ${NUMBER.format(Number(new Decimal(String(v??0)).toFixed(2)))}`;
const owner=(u:User)=>requireThat(direction(u),403,'FORBIDDEN','Solo el propietario y la gerencia ven esta información.');
const obj=(props:Row,required:string[]=[])=>({type:'object',properties:props,required,additionalProperties:false});
const clamp=(v:unknown,min:number,max:number,def:number)=>{const n=Math.trunc(Number(v));return Number.isFinite(n)&&n>=min?Math.min(n,max):def;};
const month=/^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const monthName=(ym:string)=>`${MONTHS[Number(ym.slice(5,7))-1]} ${ym.slice(0,4)}`;
const shift=(ym:string,delta:number)=>{const d=new Date(Date.UTC(Number(ym.slice(0,4)),Number(ym.slice(5,7))-1+delta,1));return d.toISOString().slice(0,7);};

export function agentTools(rt:Runtime):AgentTool[]{
 const shared:AgentTool[]=FROM_MCP.map(name=>{const t=rt.mcp.tools.find(x=>x.name===name);if(!t)throw new Error('Falta la herramienta MCP '+name);return {name:t.name,description:t.description,inputSchema:t.inputSchema,run:t.run};});
 const fv=rt.financeViews;
 const exp={expediente:{type:'string',description:'Código interno (EXP-…) o número judicial.'}};
 const own:AgentTool[]=[
  {name:'resumen_financiero',description:'Resumen económico de TODO el estudio hoy: por cobrar, vencido, cobrado en el mes, gastos por facturar y por aprobar, por moneda, y los expedientes con más deuda. Úsala para «¿cómo vamos?», «¿cuánto nos deben?», «¿cuánto cobramos este mes?».',
   inputSchema:obj({}),
   run:async(sql,u)=>{owner(u);const s=await fv.handle('getFinanceSummary',sql,u,'',{},{});
    const cifras:Cifra[]=s.currencies.flatMap((c:Row)=>[{label:`Por cobrar (${c.currency})`,valor:money(c.currency,c.receivable)},{label:`Vencido (${c.currency})`,valor:money(c.currency,c.overdue),alerta:Number(c.overdue)>0},{label:`Cobrado este mes (${c.currency})`,valor:money(c.currency,c.collectedMonth)},{label:`Gastos por facturar (${c.currency})`,valor:money(c.currency,c.costsToBill)}]);
    cifras.push({label:'Gastos por aprobar',valor:String(s.costsToApprove),alerta:s.costsToApprove>0});
    return {economic:true,tarjeta:{titulo:'Resumen financiero del estudio',cifras},result:{hoy:s.today,porMoneda:s.currencies.map((c:Row)=>({moneda:c.currency,porCobrar:money(c.currency,c.receivable),vencido:money(c.currency,c.overdue),cobradoEsteMes:money(c.currency,c.collectedMonth),gastosPorFacturar:money(c.currency,c.costsToBill),facturadoPendiente:money(c.currency,c.invoicedOutstanding)})),gastosPorAprobar:s.costsToApprove,
     expedientesConDeuda:s.cases.slice(0,10).map((c:Row)=>({expediente:c.caseCode,titulo:c.caseTitle,cliente:c.clientName,saldo:money(c.currency,c.balance),vencido:money(c.currency,c.overdue),proximoVencimiento:c.nextDueOn}))}};}},
  {name:'cuotas_por_cobrar',description:'Cuotas de honorarios pendientes de cobro en todo el estudio (cliente, expediente, vencimiento y saldo). Con solo_vencidas=true, solo las atrasadas.',
   inputSchema:obj({solo_vencidas:{type:'boolean',description:'Solo cuotas vencidas.'},limite:{type:'integer',minimum:1,maximum:100,description:'Máximo de cuotas (por defecto 30).'}}),
   run:async(sql,u,a)=>{owner(u);const overdue=a.solo_vencidas===true;const r=await fv.handle('listReceivables',sql,u,'',{},{limit:String(clamp(a.limite,1,100,30)),...(overdue?{overdue:'true'}:{})});
    const totals=new Map<string,Decimal>();for(const i of r.items)totals.set(i.currency,(totals.get(i.currency)||new Decimal(0)).plus(i.balance));
    return {economic:true,tarjeta:{titulo:overdue?'Cuotas vencidas':'Cuotas por cobrar',cifras:[{label:'Cuotas',valor:String(r.items.length)+(r.nextCursor?'+':'')},...[...totals].map(([c,v])=>({label:`Saldo (${c})`,valor:money(c,v),alerta:overdue}))]},
     result:{soloVencidas:overdue,hayMas:!!r.nextCursor||undefined,cuotas:r.items.map((i:Row)=>({cliente:i.clientName,expediente:i.caseCode,titulo:i.caseTitle,tipo:i.kind,vence:i.dueOn,monto:money(i.currency,i.amount),pagado:money(i.currency,i.paid),saldo:money(i.currency,i.balance),vencida:i.overdue}))}};}},
  {name:'gastos_por_aprobar',description:'Gastos registrados por el equipo que esperan aprobación (expediente, descripción, monto y fecha).',
   inputSchema:obj({}),
   run:async(sql,u)=>{owner(u);const rows=(await sql.query("SELECT k.description,k.amount::text amount,k.currency,k.data->>'date' date,c.code,u.name registered FROM costs k JOIN cases c ON c.id=k.case_id AND c.firm_id=k.firm_id JOIN users u ON u.id=k.registered_by AND u.firm_id=k.firm_id WHERE k.firm_id=$1 AND k.approval='registered' ORDER BY coalesce(k.data->>'date','') DESC,k.id LIMIT 50",[u.firm_id])).rows;
    const totals=new Map<string,Decimal>();for(const k of rows)totals.set(k.currency,(totals.get(k.currency)||new Decimal(0)).plus(k.amount));
    return {economic:true,tarjeta:{titulo:'Gastos por aprobar',cifras:[{label:'Gastos',valor:String(rows.length),alerta:rows.length>0},...[...totals].map(([c,v])=>({label:`Total (${c})`,valor:money(c,v)}))]},result:{gastos:rows.map(k=>({expediente:k.code,descripcion:k.description,monto:money(k.currency,k.amount),fecha:k.date||undefined,registradoPor:k.registered}))}};}},
  {name:'finanzas_expediente',description:'Economía de UN expediente: acuerdo de honorarios, cuotas (pagadas, pendientes, vencidas), abonos, gastos y facturación.',
   inputSchema:obj(exp,['expediente']),
   run:async(sql,u,a)=>{owner(u);const c=await rt.mcp.resolve(sql,u,a.expediente);const f=await fv.handle('getCaseFinance',sql,u,c.id,{},{});
    const t=f.totals,cur=t?.currency;
    const cifras:Cifra[]=t?[{label:'Honorarios pactados',valor:money(cur,t.scheduled)},{label:'Cobrado',valor:money(cur,t.received)},{label:'Saldo',valor:money(cur,t.balance)},{label:'Vencido',valor:money(cur,t.overdue),alerta:Number(t.overdue)>0}]:[{label:'Honorarios',valor:'Sin acuerdo registrado'}];
    for(const k of f.costs)if(Number(k.toApprove)>0||Number(k.toBill)>0)cifras.push({label:`Gastos por facturar (${k.currency})`,valor:money(k.currency,k.toBill)});
    return {caseId:c.id,economic:true,tarjeta:{titulo:`Finanzas de ${c.code}`,cifras},result:{expediente:c.code,titulo:c.title,
     honorarios:t?{moneda:cur,tipo:f.agreement?.status,pactado:money(cur,t.scheduled),cobrado:money(cur,t.received),saldo:money(cur,t.balance),vencido:money(cur,t.overdue),
      cuotas:f.installments.map((i:Row)=>({tipo:i.kind,vence:i.dueOn,monto:money(cur,i.amount),pagado:money(cur,i.paid),saldo:money(cur,i.balance),estado:i.status,vencida:i.overdue})),
      ultimosAbonos:f.receipts.slice(0,10).map((r:Row)=>({fecha:r.date,monto:money(r.currency||cur,r.amount),anulado:r.reversed||undefined}))}:'Sin acuerdo de honorarios registrado',
     gastos:f.costs.map((k:Row)=>({moneda:k.currency,porAprobar:money(k.currency,k.toApprove),porFacturar:money(k.currency,k.toBill),enFacturacion:money(k.currency,k.inBilling),facturado:money(k.currency,k.billed)})),
     facturacion:f.billing.map((b:Row)=>({estado:b.status,total:money(b.currency,b.total),saldo:b.invoice?money(b.currency,b.invoice.balance):undefined,vencida:b.invoice?.overdue||undefined}))}};}},
  {name:'cobrado_por_mes',description:'Lo cobrado (abonos de honorarios + pagos de gastos facturados) por mes y moneda. Usa «mes» (AAAA-MM) para un mes concreto, o «meses» para los últimos N meses incluido el actual.',
   inputSchema:obj({mes:{type:'string',description:'Mes AAAA-MM si lo nombran («noviembre» → el de la fecha de hoy o el anterior).'},meses:{type:'integer',minimum:1,maximum:12,description:'Últimos N meses (por defecto 6).'}}),
   run:async(sql,u,a)=>{owner(u);const now=limaToday().slice(0,7);
    const one_=typeof a.mes==='string'&&month.test(a.mes);const last=one_?a.mes:now,n=one_?1:clamp(a.meses,1,12,6),first=shift(last,-(n-1));
    const rows=(await sql.query(`SELECT to_char(date,'YYYY-MM') ym,currency,sum(amount)::text s FROM (SELECT date,currency,amount FROM fee_receipts WHERE firm_id=$1 UNION ALL SELECT date,currency,amount FROM payments WHERE firm_id=$1) x WHERE date>=($2||'-01')::date AND date<(($3||'-01')::date+interval '1 month') GROUP BY 1,2 ORDER BY 1,2`,[u.firm_id,first,last])).rows;
    const months:string[]=[];for(let i=0;i<n;i++)months.push(shift(first,i));
    const data=months.map(m=>{const found=rows.filter(r=>r.ym===m).map(r=>money(r.currency,r.s));return {mes:monthName(m),cobrado:found.length?found:['nada registrado']};});
    return {economic:true,tarjeta:{titulo:n===1?`Cobrado en ${monthName(last)}`:`Cobrado por mes (${monthName(first)} a ${monthName(last)})`,cifras:data.map(d=>({label:d.mes,valor:d.cobrado.join(' · ')}))},result:{meses:data}};}},
  {name:'resumen_cartera',description:'Panorama de la cartera del estudio: clientes, casos y expedientes por estado, y expedientes judiciales/extrajudiciales.',
   inputSchema:obj({}),
   run:async(sql,u)=>{owner(u);
    const clients=await one(sql,'SELECT count(*) FILTER (WHERE NOT archived)::int activos,count(*) FILTER (WHERE archived)::int archivados FROM clients WHERE firm_id=$1',[u.firm_id]);
    const projects=(await sql.query('SELECT status,count(*)::int n FROM projects WHERE firm_id=$1 GROUP BY status',[u.firm_id])).rows;
    const cases=(await sql.query('SELECT status,type,count(*)::int n FROM cases WHERE firm_id=$1 AND NOT archived GROUP BY status,type',[u.firm_id])).rows;
    const by=(rows:Row[],k:string)=>rows.reduce<Record<string,number>>((m,r)=>({...m,[r[k]]:(m[r[k]]||0)+r.n}),{});
    const cs=by(cases,'status'),ct=by(cases,'type'),ps=by(projects,'status');
    const activos=(cs.open||0)+(cs.in_progress||0);
    return {tarjeta:{titulo:'Cartera del estudio',cifras:[{label:'Clientes activos',valor:String(clients.activos)},{label:'Casos activos',valor:String(ps.active||0)},{label:'Expedientes en trámite',valor:String(activos)},{label:'Expedientes suspendidos',valor:String(cs.suspended||0)},{label:'Expedientes cerrados',valor:String(cs.closed||0)}]},
     result:{clientes:clients,casosPorEstado:ps,expedientesPorEstado:cs,expedientesPorTipo:ct}};}},
  {name:'carga_del_equipo',description:'Carga de trabajo por persona del equipo: expedientes a su cargo, tareas pendientes y atrasadas, plazos vigentes y vencidos. Úsala para «¿quién está más cargado?», «¿cómo va Mónica?», «¿hay plazos vencidos?».',
   inputSchema:obj({persona:{type:'string',description:'Nombre (o parte) de una persona; vacío para todo el equipo.'}}),
   run:async(sql,u,a)=>{owner(u);const today=limaToday();const filter=typeof a.persona==='string'&&a.persona.trim()?a.persona.trim().slice(0,60):null;
    const rows=(await sql.query(`SELECT u.name,u.role,
      (SELECT count(*) FROM cases c WHERE c.firm_id=u.firm_id AND c.responsible_id=u.id AND NOT c.archived AND c.status IN ('open','in_progress'))::int expedientes,
      (SELECT count(*) FROM tasks t WHERE t.firm_id=u.firm_id AND t.assignee_id=u.id AND t.status IN ('pending','in_progress'))::int tareas,
      (SELECT count(*) FROM tasks t WHERE t.firm_id=u.firm_id AND t.assignee_id=u.id AND t.status IN ('pending','in_progress') AND coalesce(t.data->>'dueOn',left(t.data->>'dueAt',10))<$2)::int tareas_atrasadas,
      (SELECT count(*) FROM deadlines d WHERE d.firm_id=u.firm_id AND d.responsible_id=u.id AND d.status IN ('pending_verification','active') AND d.due_on>=$2::date)::int plazos,
      (SELECT count(*) FROM deadlines d WHERE d.firm_id=u.firm_id AND d.responsible_id=u.id AND (d.status='overdue_unfiled' OR (d.status IN ('pending_verification','active') AND d.due_on<$2::date)))::int plazos_vencidos
      FROM users u WHERE u.firm_id=$1 AND u.active AND u.role<>'client'${filter?' AND u.name ILIKE $3':''} ORDER BY u.name`,filter?[u.firm_id,today,'%'+filter.replace(/[%_\\]/g,m=>'\\'+m)+'%']:[u.firm_id,today])).rows;
    requireThat(rows.length,404,'NOT_FOUND','No encontré a esa persona en el equipo.');
    const sum=(k:string)=>rows.reduce((s,r)=>s+r[k],0);
    return {tarjeta:{titulo:filter&&rows.length===1?`Carga de ${rows[0].name}`:'Carga del equipo',cifras:[{label:'Expedientes en trámite',valor:String(sum('expedientes'))},{label:'Tareas pendientes',valor:String(sum('tareas'))},{label:'Tareas atrasadas',valor:String(sum('tareas_atrasadas')),alerta:sum('tareas_atrasadas')>0},{label:'Plazos vigentes',valor:String(sum('plazos'))},{label:'Plazos vencidos',valor:String(sum('plazos_vencidos')),alerta:sum('plazos_vencidos')>0}]},
     result:{hoy:today,equipo:rows.map(r=>({nombre:r.name,perfil:r.role,expedientesEnTramite:r.expedientes,tareasPendientes:r.tareas,tareasAtrasadas:r.tareas_atrasadas,plazosVigentes:r.plazos,plazosVencidos:r.plazos_vencidos}))}};}},
 ];
 return [...own,...shared];
}
