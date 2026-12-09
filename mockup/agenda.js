'use strict';
// Calendario de actividades · prototipo con datos ficticios.
// Plazos, audiencias, tareas y vencimientos de cobro conservan su naturaleza: el calendario solo los ubica en el tiempo.
db.hearings=[
 {id:1,caseId:'EXP-2026-090',name:'Reunión de conciliación con la contraparte',date:'2026-10-22',time:'16:00',place:'Centro de Conciliación Lima Norte',person:'Lucía Torres'},
 {id:2,caseId:'EXP-2026-076',name:'Audiencia única de sucesión intestada',date:'2026-11-12',time:'09:30',place:'1.er Juzgado de Paz Letrado de Lima',person:'Diego Paredes'},
 {id:3,caseId:'EXP-2026-089',name:'Audiencia de saneamiento',date:'2026-11-20',time:'11:00',place:'5.° Juzgado Civil de Lima',person:'Lucía Torres'}];
db.tasks.push(
 {caseId:'EXP-2026-076',name:'Recopilar partidas de los herederos',person:'Paola Díaz',date:'2026-10-21',status:'Completada'},
 {caseId:'EXP-2026-089',name:'Reunión de avance con el cliente',person:'Lucía Torres',date:'2026-10-27',status:'Completada'},
 {caseId:'EXP-2026-076',name:'Preparar alegatos para la audiencia',person:'Paola Díaz',date:'2026-11-10',status:'Pendiente'});
const calTypes={plazo:['Plazos','gold'],audiencia:['Audiencias','blue'],tarea:['Tareas',''],cobro:['Cobros','red']};
let calState={month:DEMO_DATE.slice(0,7),mode:'mes',day:DEMO_DATE,show:{plazo:true,audiencia:true,tarea:true,cobro:true}};
const pad=n=>String(n).padStart(2,'0'),ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`,parseYmd=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1,12);};
const calWeekdays=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
function calEvents(all=false){
  const ev=[];
  db.deadlines.filter(d=>can(lookup(d.caseId),'read')).forEach(d=>ev.push({type:'plazo',date:d.date,caseId:d.caseId,title:d.name,detail:'Responsable '+d.person+' · '+d.basis,status:d.status,warn:d.status==='Pendiente de verificación',tab:'plazos'}));
  db.hearings.filter(h=>can(lookup(h.caseId),'read')).forEach(h=>ev.push({type:'audiencia',date:h.date,time:h.time,caseId:h.caseId,title:h.name,detail:h.place+' · '+h.person,tab:'resumen'}));
  db.tasks.filter(t=>can(lookup(t.caseId),'read')).forEach(t=>ev.push({type:'tarea',date:t.date,caseId:t.caseId,title:t.name,detail:t.person,status:t.status,done:['Completada','Cancelada'].includes(t.status),tab:'tareas'}));
  (db.fees||[]).filter(f=>econ(lookup(f.caseId))).forEach(f=>f.installments.filter(i=>i.dueOn&&i.approval==='Aprobado').forEach(i=>{const st=feeInstStatus(f,i);ev.push({type:'cobro',date:i.dueOn,caseId:f.caseId,title:feeKinds[i.kind]+' · '+money(i.cents,f.currency),detail:'Honorario del expediente',status:st,done:st==='Pagado',warn:st.includes('encido'),tab:'honorarios'});}));
  db.invoices.filter(i=>i.status==='Confirmado'&&i.due).forEach(i=>{const c=db.costs.find(k=>i.costIds.includes(k.id))?.caseId;if(c&&econ(lookup(c)))ev.push({type:'cobro',date:i.due,caseId:c,title:i.id+' · saldo '+money(i.total-i.paid,i.currency),detail:'Comprobante de costos',status:i.paid>=i.total?'Cobrado':'Por cobrar',done:i.paid>=i.total,tab:'costos'});});
  return ev.filter(e=>e.date&&(all||calState.show[e.type])).sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time||''));
}
function calSet(k,v){calState[k]=v;if(k==='day')calState.month=v.slice(0,7);render();}
function calToggle(t){calState.show[t]=!calState.show[t];render();}
function calMove(step){
  if(calState.mode==='mes'){const d=parseYmd(calState.month+'-01');d.setMonth(d.getMonth()+step);calState.month=ymd(d).slice(0,7);if(calState.day.slice(0,7)!==calState.month)calState.day=calState.month+'-01';}
  else{const d=parseYmd(calState.day);d.setDate(d.getDate()+7*step);calState.day=ymd(d);calState.month=calState.day.slice(0,7);}
  render();
}
function calToday(){calState.day=DEMO_DATE;calState.month=DEMO_DATE.slice(0,7);render();}
function calOpen(caseId,tab){openPanel(caseId);if(panelLabels[tab]&&(!['costos','honorarios'].includes(tab)||econ(lookup(caseId))))panelTab=tab;renderPanel();}
function calChip(e,full=false){
  const label=(e.time?e.time+' ':'')+e.title;
  return `<button class="cal-chip ${e.type}${e.done?' done':''}${e.warn?' warn':''}" onclick="event.stopPropagation();calOpen('${e.caseId}','${e.tab}')" title="${esc(calTypes[e.type][0]+' · '+e.caseId+' · '+label)}">${full?`<b>${esc(label)}</b><small>${calTypes[e.type][0].replace(/s$/,'')} · ${e.caseId} · ${esc(e.detail)}</small>${e.status?tag(e.status,e.warn?'gold':e.done?'':'blue'):''}`:esc(label)}</button>`;
}
function calDays(){
  if(calState.mode==='semana'){const d=parseYmd(calState.day),start=new Date(d);start.setDate(d.getDate()-((d.getDay()+6)%7));return Array.from({length:7},(_,i)=>{const x=new Date(start);x.setDate(start.getDate()+i);return ymd(x);});}
  const first=parseYmd(calState.month+'-01'),start=new Date(first);start.setDate(1-((first.getDay()+6)%7));
  const last=new Date(first.getFullYear(),first.getMonth()+1,0,12),cells=Math.ceil(((first.getDay()+6)%7+last.getDate())/7)*7;
  return Array.from({length:cells},(_,i)=>{const x=new Date(start);x.setDate(start.getDate()+i);return ymd(x);});
}
function calTitle(){
  if(calState.mode==='mes')return cap(parseYmd(calState.month+'-01').toLocaleDateString('es-PE',{month:'long',year:'numeric'}));
  const ds=calDays(),f=s=>parseYmd(s).toLocaleDateString('es-PE',{day:'numeric',month:'short'});return `Semana del ${f(ds[0])} al ${f(ds[6])}`;
}
function calendar(){
  const ev=calEvents(),days=calDays(),week=calState.mode==='semana',limit=week?8:3;
  const head=`<div class="cal-head"><div class="actions">${btn('‹',"calMove(-1)",true).replace('<button','<button aria-label="Anterior"')}${btn('Hoy',"calToday()",true)}${btn('›',"calMove(1)",true).replace('<button','<button aria-label="Siguiente"')}</div><h3 class="cal-title">${calTitle()}</h3><div class="cal-mode" role="group" aria-label="Vista">${[['mes','Mes'],['semana','Semana']].map(([m,l])=>`<button class="${calState.mode===m?'active':''}" aria-pressed="${calState.mode===m}" onclick="calSet('mode','${m}')">${l}</button>`).join('')}</div></div>`;
  const legend=`<div class="cal-legend">${Object.entries(calTypes).filter(([t])=>t!=='cobro'||db.cases.some(econ)).map(([t,[l]])=>`<label class="cal-key ${t}"><input type="checkbox" ${calState.show[t]?'checked':''} onchange="calToggle('${t}')"><span></span>${l} <small>${calEvents(true).filter(e=>e.type===t).length}</small></label>`).join('')}</div>`;
  const grid=`<div class="cal-grid ${week?'week':''}">${calWeekdays.map(w=>`<div class="cal-wd">${w}</div>`).join('')}${days.map(d=>{const es=ev.filter(e=>e.date===d),other=!week&&d.slice(0,7)!==calState.month,dt=parseYmd(d);return `<div class="cal-day${other?' other':''}${d===DEMO_DATE?' today':''}${d===calState.day?' selected':''}${es.length?'':' empty'}" role="button" tabindex="0" aria-label="${dt.toLocaleDateString('es-PE',{weekday:'long',day:'numeric',month:'long'})}: ${es.length} actividad(es)" onclick="calSet('day','${d}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();calSet('day','${d}')}"><div class="cal-num"><span class="cal-dow">${dt.toLocaleDateString('es-PE',{weekday:'short'})}</span>${dt.getDate()}<span class="cal-mon"> ${dt.toLocaleDateString('es-PE',{month:'short'})}</span>${d===DEMO_DATE?'<em>Hoy</em>':''}</div>${es.slice(0,limit).map(e=>calChip(e)).join('')}${es.length>limit?`<span class="cal-more">+${es.length-limit} más</span>`:''}</div>`;}).join('')}</div>`;
  const shown=days.filter(d=>week||d.slice(0,7)===calState.month);
  const empty=!ev.some(e=>shown.includes(e.date))?note('Sin actividades en este periodo. Usa ‹ › para moverte.'):'';
  return card('Calendario de actividades',head+legend+grid+empty);
}
function calDayDetail(){
  const es=calEvents().filter(e=>e.date===calState.day),d=parseYmd(calState.day);
  return card('Actividades del '+d.toLocaleDateString('es-PE',{weekday:'long',day:'numeric',month:'long'}),es.map(e=>`<div class="cal-detail">${calChip(e,true)}</div>`).join('')||note('Sin actividades este día.'));
}
function calUpcoming(){
  const es=calEvents().filter(e=>e.date>=DEMO_DATE&&!e.done).slice(0,8);
  return card('Próximas actividades',es.map(e=>`<div class="cal-detail"><span class="cal-date">${parseYmd(e.date).toLocaleDateString('es-PE',{day:'numeric',month:'short'})}</span>${calChip(e,true)}</div>`).join('')||note('Sin actividades próximas.'));
}
function newHearing(){
  modal('Programar audiencia o reunión',caseSelect('edit')+field('Título','name','text','','required minlength="3"')+field('Fecha','date','date',DEMO_DATE,'required')+field('Hora','time','time','09:00','required')+field('Lugar o enlace','place','text','','required')+select('Asiste','person',['Lucía Torres','Diego Paredes','Paola Díaz'])+note('La audiencia no reemplaza el plazo: si genera un plazo, se propone y verifica por separado.'),f=>{const c=lookup(f.get('caseId'));db.hearings.push({id:Date.now(),caseId:c.id,name:f.get('name'),date:f.get('date'),time:f.get('time'),place:f.get('place'),person:f.get('person')});log('Programó audiencia · '+f.get('name'),c.id);calState.day=f.get('date');calState.month=calState.day.slice(0,7);done('Audiencia programada');});
}
function agendaPage(){
  const acts=(visible().some(c=>can(c,'task'))?btn('Nueva tarea',"newTask()"):'')+(visible().some(c=>can(c,'edit'))?btn('Programar audiencia',"newHearing()",true):'');
  return page('Agenda y tareas','Calendario de plazos, audiencias, tareas y cobros de tu ámbito. Cada actividad conserva su naturaleza y su verificación.',calendar()+`<div class="layout"><div>${calDayDetail()}</div><div>${calUpcoming()}</div></div>`+note('Los plazos pendientes de verificación siguen marcados y alertando. Los cobros solo los ven perfiles con permiso económico.')+tasks()+card('Plazos y pendientes',deadlineList()),acts);
}
