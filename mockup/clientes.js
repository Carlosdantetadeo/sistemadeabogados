'use strict';
// Ficha del cliente · prototipo con datos ficticios.
// Jerarquía: Cliente → Caso (encargo personal o empresarial) → Expediente (procedimiento judicial o extrajudicial).
db.clientInfo={
 'Alejandro García':{type:'Persona',doc:'DNI 4•••••18',email:'alejandro.garcia@ejemplo.pe',phone:'+51 9•• ••• 214',since:'2025-03-10'},
 'Carolina Rojas':{type:'Persona',doc:'DNI 7•••••02',email:'carolina.rojas@ejemplo.pe',phone:'+51 9•• ••• 538',since:'2026-02-21'}};
let selectedClient=null;
const kindTag=p=>p.kind?tag(p.kind,p.kind==='Empresarial'?'blue':''):tag('Sin tipo','gold');
function openClient(name){selectedClient=name;go('cliente');}
// Ruta de ubicación para no perderse entre los tres niveles.
function trail(){
  if(role==='client')return '';
  let parts=[];
  if(view==='cliente'&&selectedClient)parts=[['Clientes',"go('clientes')"],[esc(selectedClient)]];
  else if(view==='proyecto'){const p=db.projects.find(p=>p.id===selectedProject);if(p)parts=[['Clientes',"go('clientes')"],[esc(p.client),`openClient(${jsArg(p.client)})`],['Caso: '+esc(p.name)]];}
  else if(view==='expediente'){const c=cur(),p=c&&db.projects.find(p=>p.id===c.project);if(c&&p)parts=[['Clientes',"go('clientes')"],[esc(p.client),`openClient(${jsArg(p.client)})`],['Caso: '+esc(p.name),`openProject('${p.id}')`],['Expediente '+c.id]];}
  if(!parts.length)return '';
  return `<nav class="trail" aria-label="Ubicación">${parts.map(([l,a],i)=>a&&i<parts.length-1?`<button class="link-button" onclick="${a}">${l}</button>`:`<span ${i===parts.length-1?'aria-current="page"':''}>${l}</span>`).join('<span class="trail-sep" aria-hidden="true">›</span>')}</nav>`;
}
function clientCaseRow(c){
  return `<div class="client-case"><button class="link-button" onclick="openCase('${c.id}')">${c.id}</button><span class="grow">${esc(c.name)}<small>${esc(c.type)} · ${esc(c.stage)} · ${esc(c.lawyer)}</small></span>${tag(c.status)}<button class="icon-btn" title="Vista rápida" aria-label="Vista rápida de ${esc(c.name)}" onclick="openPanel('${c.id}')">▸</button></div>`;
}
function clientAsunto(p){
  const cs=visible().filter(c=>c.project===p.id),f=cs.filter(econ).map(c=>feeOf(c.id)).filter(Boolean);
  const fees=[...new Set(f.map(x=>x.currency))].map(cur=>{const s=f.filter(x=>x.currency===cur).map(feeSummary);return `${cur} · cobrado ${money(s.reduce((a,v)=>a+v.received,0),cur)} · saldo ${money(s.reduce((a,v)=>a+Math.max(0,v.balance),0),cur)}`;}).join(' / ');
  return `<article class="client-caso"><div class="client-caso-head"><div class="grow"><button class="link-button" onclick="openProject('${p.id}')"><b>${esc(p.name)}</b></button><small>${p.id} · ${esc(p.matter||'Sin materia')}${p.company?' · '+esc(p.company):''} · Líder ${esc(p.lead)}</small>${fees?`<small class="client-caso-fees">Honorarios: ${fees}</small>`:''}</div>${tag(p.status)}</div>${cs.map(clientCaseRow).join('')||note('Sin expedientes visibles para ti en este caso.')}<div class="actions">${btn('Abrir caso',`openProject('${p.id}')`,true)}${(globalAccess()||cs.some(c=>can(c,'create')))&&p.status==='Activo'?btn('Nuevo expediente',`newCase('${p.id}')`,true):''}</div></article>`;
}
function clientPage(){
  const name=selectedClient,ps=accessibleProjects().filter(p=>p.client===name);
  if(!name||!ps.length&&!visible().some(c=>c.client===name))return page('Cliente no disponible','No tienes casos habilitados de este cliente.',note('La ficha solo muestra casos y expedientes de tu ámbito.'),btn('← Volver a clientes',"go('clientes')",true));
  const info=db.clientInfo[name]||{type:'Persona'},cs=visible().filter(c=>c.client===name),open=cs.filter(c=>c.status!=='Cerrado').length;
  const groups=[['Personal','Casos personales','Familia, patrimonio, sucesiones, laboral u otros casos propios del cliente.'],['Empresarial','Casos empresariales','Casos de empresas del cliente. Se agrupan por empresa.']];
  const section=([k,title,desc])=>{
    const xs=ps.filter(p=>(p.kind||'Personal')===k);
    let body;
    if(k==='Empresarial'){const cos=[...new Set(xs.map(p=>p.company||'Empresa sin indicar'))];body=cos.map(co=>`<h3 class="client-company">${esc(co)}</h3>`+xs.filter(p=>(p.company||'Empresa sin indicar')===co).map(clientAsunto).join('')).join('');}
    else body=xs.map(clientAsunto).join('');
    return card(`${title} <small class="cost-count">${xs.length}</small>`,`<p class="client-group-desc">${desc}</p>`+(body||note(k==='Personal'?'Sin casos personales.':'Sin casos empresariales.')),role!=='client'&&(globalAccess()||cs.some(c=>can(c,'create')))?btn(k==='Personal'?'Nuevo caso personal':'Nuevo caso empresarial',`newProjectFor(${jsArg(name)},'${k}')`,true):'');
  };
  const showFees=cs.some(econ);
  const head=`<div class="metrics client-metrics">${[['Casos',ps.length,ps.filter(p=>p.kind==='Personal').length+' personal(es) · '+ps.filter(p=>p.kind==='Empresarial').length+' empresarial(es)'],['Expedientes',cs.length,open+' abiertos o en trámite'],['Empresas',new Set(ps.filter(p=>p.kind==='Empresarial').map(p=>p.company)).size,'Vinculadas a casos empresariales']].map(m=>`<div class="metric"><div class="metric-top">${m[0]}</div><strong>${m[1]}</strong><small>${m[2]}</small></div>`).join('')}</div>`;
  const data=card('Datos del cliente',`<div class="meta-grid"><div><small>Tipo</small>${esc(info.type)}</div><div><small>Documento</small>${esc(info.doc||'—')}</div><div><small>Contacto</small>${esc(info.email||'—')}<small class="fee-sub">${esc(info.phone||'')}</small></div><div><small>Cliente desde</small>${esc(info.since||'—')}</div></div>`);
  const fees=showFees?card('Honorarios del cliente',clientFeeStrip(name)+`<div class="actions">${btn('Detalle por expediente',`clientFeesModal(${jsArg(name)})`,true)}${btn('Ver en resumen financiero',`sumFilter={client:${jsArg(name)},caseId:'Todos',from:'',to:''};go('resumen')`,true)}</div>`):'';
  return page(esc(name),`${esc(info.type)} · Cada caso es un encargo del cliente y agrupa sus expedientes.`,head+`<div class="layout"><div>${groups.map(section).join('')}</div><div>${data}${fees}</div></div>`,btn('← Volver a clientes',"go('clientes')",true));
}
function newProjectFor(client,kind){newProject(client);const k=$('#dialog-form select[name=kind]');if(k)k.value=kind;}
// Listado de clientes: cada cliente con sus casos (personales y empresariales) y los expedientes de cada caso.
let clientQuery='';
function clientItem(name){
  const ps=accessibleProjects().filter(p=>p.client===name),cs=visible().filter(c=>c.client===name),info=db.clientInfo?.[name]||{type:'Persona'};
  const n=k=>ps.filter(p=>(p.kind||'Personal')===k).length;
  const caseLine=p=>{const xs=cs.filter(c=>c.project===p.id);return `<div class="ct-case"><div class="ct-case-head"><button class="link-button" onclick="openProject('${p.id}')">${esc(p.name)}</button>${kindTag(p)}<small>${esc(p.matter||'')}${p.company?' · '+esc(p.company):''}</small></div>${xs.map(c=>`<div class="ct-exp"><button class="link-button" onclick="openCase('${c.id}')">${c.id}</button><span class="grow">${esc(c.name)} <small>${esc(c.type)} · ${esc(c.stage)}</small></span>${tag(c.status)}</div>`).join('')||'<div class="ct-exp"><small>Sin expedientes visibles para ti.</small></div>'}</div>`;};
  const order=[...ps.filter(p=>(p.kind||'Personal')==='Personal'),...ps.filter(p=>p.kind==='Empresarial')];
  return `<article class="client-item ct"><div class="ct-head"><div class="grow"><button class="link-button client-name" onclick="openClient(${jsArg(name)})">${esc(name)}</button><small>${esc(info.type)} · ${n('Personal')} caso(s) personal(es) · ${n('Empresarial')} empresarial(es) · ${cs.length} expediente(s)</small></div><div class="actions">${btn('Abrir ficha',`openClient(${jsArg(name)})`)}${cs.some(econ)?btn('Honorarios',`clientFeesModal(${jsArg(name)})`,true):''}</div></div>${order.map(caseLine).join('')||note('Sin casos en tu ámbito.')}</article>`;
}
function clientsPage(){
  const all=[...new Set([...accessibleProjects().map(p=>p.client),...visible().map(c=>c.client)])].sort((a,b)=>a.localeCompare(b,'es')),q=clientQuery.trim().toLocaleLowerCase('es');
  const names=all.filter(n=>!q||`${n} ${accessibleProjects().filter(p=>p.client===n).map(p=>p.name+' '+(p.company||'')).join(' ')} ${visible().filter(c=>c.client===n).map(c=>c.id+' '+c.name).join(' ')}`.toLocaleLowerCase('es').includes(q));
  return page('Clientes','Cada cliente con sus casos (personales o empresariales) y los expedientes de cada caso. Abre la ficha para ver el detalle.',`<div class="toolbar"><label class="grow">Buscar cliente, caso, empresa o expediente<input type="search" value="${esc(clientQuery)}" placeholder="García, Inversiones, EXP-2026-089…" oninput="clientQuery=this.value;clearTimeout(window._cq);window._cq=setTimeout(()=>{render();const i=document.querySelector('#content input[type=search]');i.focus();i.setSelectionRange(i.value.length,i.value.length);},250)"></label></div>`+card(`Clientes <small class="cost-count">${names.length} de ${all.length}</small>`,names.map(clientItem).join('')||note('Ningún cliente coincide con la búsqueda.')),['manager','superadmin'].includes(role)?btn('Nuevo cliente',"newClient()"):'');
}
