'use strict';
// Ficha del cliente · prototipo con datos ficticios.
// Jerarquía: Cliente → Asunto (encargo personal o empresarial) → Expediente (procedimiento judicial o extrajudicial).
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
  else if(view==='proyecto'){const p=db.projects.find(p=>p.id===selectedProject);if(p)parts=[['Clientes',"go('clientes')"],[esc(p.client),`openClient(${jsArg(p.client)})`],['Asunto: '+esc(p.name)]];}
  else if(view==='expediente'){const c=cur(),p=c&&db.projects.find(p=>p.id===c.project);if(c&&p)parts=[['Clientes',"go('clientes')"],[esc(p.client),`openClient(${jsArg(p.client)})`],['Asunto: '+esc(p.name),`openProject('${p.id}')`],['Expediente '+c.id]];}
  if(!parts.length)return '';
  return `<nav class="trail" aria-label="Ubicación">${parts.map(([l,a],i)=>a&&i<parts.length-1?`<button class="link-button" onclick="${a}">${l}</button>`:`<span ${i===parts.length-1?'aria-current="page"':''}>${l}</span>`).join('<span class="trail-sep" aria-hidden="true">›</span>')}</nav>`;
}
function clientCaseRow(c){
  return `<div class="client-case"><button class="link-button" onclick="openCase('${c.id}')">${c.id}</button><span class="grow">${esc(c.name)}<small>${esc(c.type)} · ${esc(c.stage)} · ${esc(c.lawyer)}</small></span>${tag(c.status)}<button class="icon-btn" title="Vista rápida" aria-label="Vista rápida de ${esc(c.name)}" onclick="openPanel('${c.id}')">▸</button></div>`;
}
function clientAsunto(p){
  const cs=visible().filter(c=>c.project===p.id),f=cs.filter(econ).map(c=>feeOf(c.id)).filter(Boolean);
  const fees=[...new Set(f.map(x=>x.currency))].map(cur=>{const s=f.filter(x=>x.currency===cur).map(feeSummary);return `${cur} · cobrado ${money(s.reduce((a,v)=>a+v.received,0),cur)} · saldo ${money(s.reduce((a,v)=>a+Math.max(0,v.balance),0),cur)}`;}).join(' / ');
  return `<article class="client-asunto"><div class="client-asunto-head"><div class="grow"><button class="link-button" onclick="openProject('${p.id}')"><b>${esc(p.name)}</b></button><small>${p.id} · ${esc(p.matter||'Sin materia')}${p.company?' · '+esc(p.company):''} · Líder ${esc(p.lead)}</small>${fees?`<small class="client-asunto-fees">Honorarios: ${fees}</small>`:''}</div>${tag(p.status)}</div>${cs.map(clientCaseRow).join('')||note('Sin expedientes visibles para ti en este asunto.')}<div class="actions">${btn('Abrir asunto',`openProject('${p.id}')`,true)}${(globalAccess()||cs.some(c=>can(c,'create')))&&p.status==='Activo'?btn('Nuevo expediente',`newCase('${p.id}')`,true):''}</div></article>`;
}
function clientPage(){
  const name=selectedClient,ps=accessibleProjects().filter(p=>p.client===name);
  if(!name||!ps.length&&!visible().some(c=>c.client===name))return page('Cliente no disponible','No tienes asuntos habilitados de este cliente.',note('La ficha solo muestra asuntos y expedientes de tu ámbito.'),btn('← Volver a clientes',"go('clientes')",true));
  const info=db.clientInfo[name]||{type:'Persona'},cs=visible().filter(c=>c.client===name),open=cs.filter(c=>c.status!=='Cerrado').length;
  const groups=[['Personal','Asuntos personales','Familia, patrimonio, sucesiones, laboral u otros asuntos propios del cliente.'],['Empresarial','Asuntos empresariales','Asuntos de empresas del cliente. Se agrupan por empresa.']];
  const section=([k,title,desc])=>{
    const xs=ps.filter(p=>(p.kind||'Personal')===k);
    let body;
    if(k==='Empresarial'){const cos=[...new Set(xs.map(p=>p.company||'Empresa sin indicar'))];body=cos.map(co=>`<h3 class="client-company">${esc(co)}</h3>`+xs.filter(p=>(p.company||'Empresa sin indicar')===co).map(clientAsunto).join('')).join('');}
    else body=xs.map(clientAsunto).join('');
    return card(`${title} <small class="cost-count">${xs.length}</small>`,`<p class="client-group-desc">${desc}</p>`+(body||note(k==='Personal'?'Sin asuntos personales.':'Sin asuntos empresariales.')),role!=='client'&&(globalAccess()||cs.some(c=>can(c,'create')))?btn(k==='Personal'?'Nuevo asunto personal':'Nuevo asunto empresarial',`newProjectFor(${jsArg(name)},'${k}')`,true):'');
  };
  const showFees=cs.some(econ);
  const head=`<div class="metrics client-metrics">${[['Asuntos',ps.length,ps.filter(p=>p.kind==='Personal').length+' personal(es) · '+ps.filter(p=>p.kind==='Empresarial').length+' empresarial(es)'],['Expedientes',cs.length,open+' abiertos o en trámite'],['Empresas',new Set(ps.filter(p=>p.kind==='Empresarial').map(p=>p.company)).size,'Vinculadas a asuntos empresariales']].map(m=>`<div class="metric"><div class="metric-top">${m[0]}</div><strong>${m[1]}</strong><small>${m[2]}</small></div>`).join('')}</div>`;
  const data=card('Datos del cliente',`<div class="meta-grid"><div><small>Tipo</small>${esc(info.type)}</div><div><small>Documento</small>${esc(info.doc||'—')}</div><div><small>Contacto</small>${esc(info.email||'—')}<small class="fee-sub">${esc(info.phone||'')}</small></div><div><small>Cliente desde</small>${esc(info.since||'—')}</div></div>`);
  const fees=showFees?card('Honorarios del cliente',clientFeeStrip(name)+`<div class="actions">${btn('Detalle por expediente',`clientFeesModal(${jsArg(name)})`,true)}${btn('Ver en resumen financiero',`sumFilter={client:${jsArg(name)},caseId:'Todos',from:'',to:''};go('resumen')`,true)}</div>`):'';
  return page(esc(name),`${esc(info.type)} · Cada asunto es un encargo del cliente y agrupa sus expedientes.`,head+`<div class="layout"><div>${groups.map(section).join('')}</div><div>${data}${fees}</div></div>`,btn('← Volver a clientes',"go('clientes')",true));
}
function newProjectFor(client,kind){newProject(client);const k=$('#dialog-form select[name=kind]');if(k)k.value=kind;}
