'use strict';
// Resumen financiero global · prototipo con datos ficticios.
// Junta honorarios (R23), costos (R07) y cobros de comprobantes (R08) del ámbito económico autorizado.
// Monedas siempre separadas: no hay conversión de tipo de cambio.
let sumFilter={client:'Todos',caseId:'Todos',from:'',to:''};
function setSumFilter(k,v){sumFilter[k]=v;render();}
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1),inRange=d=>!!d&&(!sumFilter.from||d>=sumFilter.from)&&(!sumFilter.to||d<=sumFilter.to);
function invoiceCase(i){return db.costs.find(k=>i.costIds.includes(k.id))?.caseId;}
// Movimientos de caja: ingresos (recibos de honorarios y abonos de comprobantes) y egresos (costos aprobados).
function finMovements(caseIds){
  const ms=[];
  db.fees.filter(f=>caseIds.includes(f.caseId)).forEach(f=>f.receipts.forEach(r=>ms.push({date:r.date,caseId:f.caseId,currency:f.currency,cents:r.cents,kind:'Honorario cobrado',dir:'in',ref:r.ref})));
  db.invoices.filter(i=>i.status==='Confirmado'&&caseIds.includes(invoiceCase(i))).forEach(i=>(i.abonos||[]).forEach(a=>ms.push({date:a.date,caseId:invoiceCase(i),currency:i.currency,cents:a.cents,kind:'Costo recuperado',dir:'in',ref:i.id+' · '+a.ref})));
  db.costs.filter(k=>caseIds.includes(k.caseId)&&k.approval==='Aprobado').forEach(k=>ms.push({date:k.date,caseId:k.caseId,currency:k.currency,cents:k.cents,kind:'Costo aprobado',dir:'out',ref:k.concept}));
  return ms.filter(m=>inRange(m.date)||(!sumFilter.from&&!sumFilter.to)).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
// Saldos a la fecha de demostración: no dependen del rango de fechas.
function finBalances(caseIds){
  const out=[];
  db.fees.filter(f=>caseIds.includes(f.caseId)).forEach(f=>f.installments.filter(i=>i.approval==='Aprobado').forEach(i=>{const due=i.cents-feePaid(f,i);if(due>0)out.push({caseId:f.caseId,currency:f.currency,cents:due,overdue:!!i.dueOn&&i.dueOn<DEMO_DATE,label:feeKinds[i.kind]+(i.dueOn?' · vence '+i.dueOn:'')});}));
  db.invoices.filter(i=>i.status==='Confirmado'&&i.paid<i.total&&caseIds.includes(invoiceCase(i))).forEach(i=>out.push({caseId:invoiceCase(i),currency:i.currency,cents:i.total-i.paid,overdue:!!i.due&&i.due<DEMO_DATE,label:i.id+(i.due?' · vence '+i.due:'')}));
  return out;
}
function finPending(caseIds){
  const ks=db.costs.filter(k=>caseIds.includes(k.caseId)&&k.approval==='Registrado').map(k=>({currency:k.currency,cents:k.cents}));
  db.fees.filter(f=>caseIds.includes(f.caseId)).forEach(f=>f.installments.filter(i=>i.approval==='Registrado').forEach(i=>ks.push({currency:f.currency,cents:i.cents})));
  return ks;
}
const byCur=(xs,cur)=>xs.filter(x=>x.currency===cur).reduce((a,x)=>a+x.cents,0);
function financeSummary(){
  const all=db.cases.filter(c=>econ(c)),clients=[...new Set(all.map(c=>c.client))].sort();
  if(!clients.includes(sumFilter.client))sumFilter.client='Todos';
  const byClient=all.filter(c=>sumFilter.client==='Todos'||c.client===sumFilter.client);
  if(!byClient.some(c=>c.id===sumFilter.caseId))sumFilter.caseId='Todos';
  const cs=byClient.filter(c=>sumFilter.caseId==='Todos'||c.id===sumFilter.caseId),ids=cs.map(c=>c.id);
  const ms=finMovements(ids),bal=finBalances(ids),pend=finPending(ids),fees=db.fees.filter(f=>ids.includes(f.caseId));
  const curs=[...new Set([...ms,...bal,...pend,...fees].map(x=>x.currency))].sort((a,b)=>a==='PEN'?-1:b==='PEN'?1:a.localeCompare(b));
  const filters=`<div class="toolbar cost-filters"><label>Cliente<select onchange="setSumFilter('client',this.value)">${['Todos',...clients].map(o=>`<option ${o===sumFilter.client?'selected':''}>${esc(o)}</option>`).join('')}</select></label><label>Expediente<select onchange="setSumFilter('caseId',this.value)">${['Todos',...byClient.map(c=>c.id)].map(o=>`<option ${o===sumFilter.caseId?'selected':''}>${o}</option>`).join('')}</select></label><label>Desde<input type="date" value="${sumFilter.from}" onchange="setSumFilter('from',this.value)"></label><label>Hasta<input type="date" value="${sumFilter.to}" onchange="setSumFilter('to',this.value)"></label>${sumFilter.client!=='Todos'||sumFilter.caseId!=='Todos'||sumFilter.from||sumFilter.to?btn('Limpiar filtros',"sumFilter={client:'Todos',caseId:'Todos',from:'',to:''};render()",true):''}</div>`;
  if(!curs.length)return page('Resumen financiero','Ingresos, egresos y saldos de tu ámbito económico autorizado.',card('Filtros',filters)+note('Sin movimientos con estos filtros.'));
  const ins=ms.filter(m=>m.dir==='in'),outs=ms.filter(m=>m.dir==='out');
  const curBlock=cur=>{
    const inc=byCur(ins,cur),exp=byCur(outs,cur),net=inc-exp,owed=byCur(bal,cur),late=byCur(bal.filter(b=>b.overdue),cur),pact=fees.filter(f=>f.currency===cur&&f.status==='Pactado').reduce((a,f)=>a+f.fixed,0),pn=pend.filter(p=>p.currency===cur);
    const hon=byCur(ins.filter(m=>m.kind==='Honorario cobrado'),cur),rec=byCur(ins.filter(m=>m.kind==='Costo recuperado'),cur);
    return `<div class="fin-cur"><h3>${cur==='PEN'?'Soles (PEN)':cur==='USD'?'Dólares (USD)':cur}</h3><div class="metrics fin-metrics">${[
      ['Ingresos cobrados',money(inc,cur),`Honorarios ${money(hon,cur)} · Costos recuperados ${money(rec,cur)}`,'in'],
      ['Egresos',money(exp,cur),'Costos aprobados del periodo','out'],
      ['Resultado neto',money(net,cur),net>=0?'Ingresos menos egresos':'Egresos superan ingresos',net>=0?'in':'out'],
      ['Por cobrar',money(owed,cur),late?`Vencido: ${money(late,cur)}`:'Sin saldos vencidos',late?'out':''],
      ['Honorarios pactados',money(pact,cur),'Monto fijo de honorarios pactados',''],
      ['Por aprobar',money(byCur(pn,cur),cur),pn.length+' costo(s) o bono(s) esperan revisión',pn.length?'warn':'']
    ].map(m=>`<div class="metric fin-${m[3]||'none'}"><div class="metric-top">${m[0]}</div><strong>${m[1]}</strong><small>${m[2]}</small></div>`).join('')}</div></div>`;
  };
  // Por expediente y moneda.
  const rows=[];cs.forEach(c=>curs.forEach(cur=>{const mi=ms.filter(m=>m.caseId===c.id&&m.currency===cur),f=fees.find(f=>f.caseId===c.id&&f.currency===cur),b=bal.filter(x=>x.caseId===c.id&&x.currency===cur);if(!mi.length&&!f&&!b.length)return;const inc=byCur(mi.filter(m=>m.dir==='in'),cur),exp=byCur(mi.filter(m=>m.dir==='out'),cur);rows.push({c,cur,pact:f?f.fixed:0,feeStatus:f?.status,inc,exp,net:inc-exp,owed:byCur(b,cur),late:b.some(x=>x.overdue)});}));
  const caseTable=`<div class="cost-table-wrap"><table class="project-table cost-table fin-table"><thead><tr><th>Expediente</th><th>Moneda</th><th>Honorario pactado</th><th>Cobrado</th><th>Egresos</th><th>Neto</th><th>Por cobrar</th></tr></thead><tbody>${rows.map(r=>`<tr><td data-label="Expediente"><button class="link-button" onclick="calOpen('${r.c.id}','honorarios')">${r.c.id}</button><small>${esc(r.c.name)} · ${esc(r.c.client)}</small></td><td data-label="Moneda">${r.cur}</td><td data-label="Honorario pactado" class="money">${r.pact?money(r.pact,r.cur):'—'}${r.feeStatus==='Borrador'?'<small>Borrador</small>':''}</td><td data-label="Cobrado" class="money">${money(r.inc,r.cur)}</td><td data-label="Egresos" class="money">${money(r.exp,r.cur)}</td><td data-label="Neto" class="money ${r.net<0?'neg':''}">${money(r.net,r.cur)}</td><td data-label="Por cobrar" class="money">${money(r.owed,r.cur)}${r.late?tag('Vencido','red'):''}</td></tr>`).join('')}</tbody></table></div>`;
  // Por mes y moneda, con barras proporcionales dentro de cada moneda.
  const months=[...new Set(ms.filter(m=>m.date).map(m=>m.date.slice(0,7)))].sort();
  const monthName=m=>cap(new Date(m+'-15T12:00:00').toLocaleDateString('es-PE',{month:'long',year:'numeric'}));
  const monthly=curs.map(cur=>{const data=months.map(mo=>{const x=ms.filter(m=>m.currency===cur&&m.date?.startsWith(mo));return {mo,inc:byCur(x.filter(m=>m.dir==='in'),cur),exp:byCur(x.filter(m=>m.dir==='out'),cur)};}).filter(d=>d.inc||d.exp),max=Math.max(1,...data.flatMap(d=>[d.inc,d.exp]));if(!data.length)return '';return `<div class="fin-month"><h3>${cur}</h3>${data.map(d=>`<div class="fin-month-row"><b>${monthName(d.mo)}</b><div class="fin-bars"><div class="fin-bar"><span class="in" style="width:${Math.round(d.inc/max*100)}%"></span><em>Ingresos ${money(d.inc,cur)}</em></div><div class="fin-bar"><span class="out" style="width:${Math.round(d.exp/max*100)}%"></span><em>Egresos ${money(d.exp,cur)}</em></div></div><strong class="${d.inc-d.exp<0?'neg':''}">${money(d.inc-d.exp,cur)}</strong></div>`).join('')}</div>`;}).join('');
  const moves=ms.slice(0,30).map(m=>`<div class="list-item"><div class="grow"><b>${esc(m.ref)}</b><small>${m.date} · ${m.caseId} · ${m.kind}</small></div>${(()=>{const v=(m.dir==='in'?1:-1)*m.cents;return `<span class="money fin-move ${v<0?'out':'in'}">${v<0?'−':'+'} ${money(Math.abs(v),m.currency)}</span>`;})()}</div>`).join('')||note('Sin movimientos en el periodo.');
  const owedList=bal.sort((a,b)=>b.overdue-a.overdue).map(b=>`<div class="list-item"><div class="grow"><b>${money(b.cents,b.currency)} · ${b.caseId}</b><small>${esc(b.label)}</small></div>${b.overdue?tag('Vencido','red'):tag('Por cobrar','gold')}</div>`).join('')||note('Nada por cobrar.');
  return page('Resumen financiero','Ingresos, egresos y saldos de todo tu ámbito económico autorizado, por moneda.',card('Filtros',filters+note('Desde/hasta filtra ingresos y egresos. Los saldos por cobrar se muestran a la fecha de hoy ('+DEMO_DATE+').'))+curs.map(curBlock).join('')+card('Por expediente',caseTable)+`<div class="layout fin-layout"><div>${card('Ingresos y egresos por mes',monthly||note('Sin movimientos.'))}${card('Últimos movimientos',moves)}</div><div>${card('Por cobrar',owedList)}</div></div>`+note('Ingresos: recibos de honorarios (netos de reversiones) y abonos de comprobantes de costos. Egresos: costos aprobados. Monedas separadas, sin tipo de cambio. Sin emisión fiscal ni conciliación bancaria.'),btn('Exportar CSV',"exportFinance()",true)+btn('Costos y facturación',"go('finanzas')",true));
}
function exportFinance(){const ids=db.cases.filter(c=>econ(c)&&(sumFilter.client==='Todos'||c.client===sumFilter.client)&&(sumFilter.caseId==='Todos'||c.id===sumFilter.caseId)).map(c=>c.id);download('resumen-financiero.csv',[['Fecha','Expediente','Tipo','Referencia','Moneda','Importe'],...finMovements(ids).map(m=>[m.date,m.caseId,m.kind,m.ref,m.currency,((m.dir==='in'?1:-1)*m.cents/100).toFixed(2)])].map(r=>r.map(csv).join(',')).join('\r\n'));toast('Resumen financiero exportado');}
