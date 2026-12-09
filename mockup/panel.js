'use strict';
// Panel lateral de vista rápida · prototipo inspirado en el patrón de drawer de Jelou.
// No sustituye la ficha completa (go('expediente')); ofrece una consulta corta sin perder el lugar en la lista.
let panelId=null,panelTab='resumen',panelScopeIds=null,panelLastFocus=null;
const panelLabels={resumen:'Resumen',cronologia:'Cronología',documentos:'Documentos',plazos:'Plazos',tareas:'Tareas',equipo:'Equipo y accesos',costos:'Costos',honorarios:'Honorarios',historial:'Historial'};
function panelScope(){
  if(panelScopeIds)return panelScopeIds.map(lookup).filter(c=>c&&can(c,'read'));
  if(typeof caseListState!=='undefined'&&caseListState.role===role){
    const s=caseListState,q=(s.q||'').trim().toLocaleLowerCase('es');
    return visible().filter(c=>(!s.status||s.status===c.status)&&(!s.project||s.project===c.project)&&(!s.lawyer||s.lawyer===c.lawyer)&&(!s.client||s.client===c.client)&&`${c.id} ${c.name} ${c.client}`.toLocaleLowerCase('es').includes(q)).sort((a,b)=>a.id.localeCompare(b.id,'es',{numeric:true}));
  }
  return visible().slice().sort((a,b)=>a.id.localeCompare(b.id,'es',{numeric:true}));
}
function openPanel(id,scopeIds){
  panelId=id;panelTab='resumen';selected=id;panelScopeIds=scopeIds&&scopeIds.length?scopeIds:null;panelLastFocus=document.activeElement;
  $('#panel-backdrop').classList.add('open');
  $('#side-panel').classList.add('open');
  $('#side-panel').setAttribute('aria-hidden','false');
  document.removeEventListener('keydown',panelKeydown);
  document.addEventListener('keydown',panelKeydown);
  renderPanel();
  setTimeout(()=>$('#panel-close')?.focus(),10);
}
function closePanel(){
  if(!panelId)return;
  $('#panel-backdrop').classList.remove('open');
  $('#side-panel').classList.remove('open');
  $('#side-panel').setAttribute('aria-hidden','true');
  document.removeEventListener('keydown',panelKeydown);
  panelId=null;panelScopeIds=null;
  panelLastFocus?.focus();
}
function panelKeydown(e){if(e.key==='Escape')closePanel();}
function panelStep(delta){
  const list=panelScope(),idx=list.findIndex(c=>c.id===panelId),next=list[idx+delta];
  if(next){panelId=next.id;selected=next.id;panelTab='resumen';renderPanel();}
}
function panelSetTab(t){panelTab=t;renderPanel();}
function copyCaseId(id){navigator.clipboard?.writeText(id).then(()=>toast('ID copiado: '+id)).catch(()=>toast('No se pudo copiar'));}
function renderPanel(){
  const c=lookup(panelId);
  if(!c){closePanel();return;}
  if(!can(c,'read')){$('#side-panel').innerHTML=`<div class="panel-head"><div><span class="eyebrow">${c.id}</span><h2>Sin acceso</h2></div><button class="icon-btn" id="panel-close" aria-label="Cerrar panel" onclick="closePanel()">×</button></div>${note('Este expediente ya no está disponible en tu ámbito autorizado.')}`;return;}
  const list=panelScope(),idx=list.findIndex(x=>x.id===c.id),tabsAllowed=role==='client'?['resumen','cronologia','documentos']:Object.keys(panelLabels).filter(t=>!['costos','honorarios'].includes(t)||econ(c));
  let body='';
  if(panelTab==='resumen')body=card('Ficha rápida',`<div class="meta-grid"><div><small>Cliente / asunto</small>${esc(c.client)} · ${asuntoLabel(c.project)}</div><div><small>Tipo / etapa</small>${esc(c.type)} · ${esc(c.stage)}</div><div><small>Estado operativo</small>${tag(c.status)}</div><div><small>Contacto responsable</small>${esc(c.lawyer)}</div>${role!=='client'?`<div><small>Seguimiento</small>${esc(c.follow)}</div><div><small>Próxima acción</small>${esc(c.next)}</div>`:''}</div>`)+(role!=='client'?card('Acciones rápidas',`<div class="actions">${can(c,'edit')?btn('Registrar actuación',"newAct()"):''}${can(c,'propose')?btn('Registrar notificación',"newNotice()",true):''}</div>`):'');
  else if(panelTab==='cronologia')body=card('Actuaciones y revisiones',db.acts.filter(a=>a.caseId===c.id&&(role!=='client'||a.published)).map(a=>`<article class="timeline-item"><b>${esc(a.title)}</b><small>${esc(a.author)} · ${a.date} · ${a.published?'Revisión publicada':'Interno'}</small><p>${esc(a.text)}</p></article>`).join('')||note('No hay actuaciones disponibles.'));
  else if(panelTab==='documentos')body=card('Versiones documentales',docList(c.id));
  else if(panelTab==='plazos')body=card('Plazos del expediente',deadlineList(c.id));
  else if(panelTab==='tareas')body=tasks(c.id);
  else if(panelTab==='equipo')body=team(c);
  else if(panelTab==='costos'){
    const ks=db.costs.filter(k=>k.caseId===c.id),invoices=db.invoices.filter(i=>i.project===c.project);
    const sum=f=>[...new Set(ks.map(k=>k.currency))].sort().map(cur=>money(ks.filter(k=>k.currency===cur&&f(k)).reduce((t,k)=>t+k.cents,0),cur)).join(' · ')||money(0);
    body=card('Costos de este expediente',(ks.length?`<div class="panel-cost-sum"><div><small>Por aprobar</small>${sum(k=>k.approval==='Registrado')}</div><div><small>Aprobado</small>${sum(k=>k.approval==='Aprobado')}</div><div><small>Facturado</small>${sum(k=>k.billing==='Facturado')}</div></div>`:'')+(ks.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).map(k=>`<div class="list-item"><div class="grow"><b>${esc(k.concept)} · ${money(k.cents,k.currency)}</b><small>${k.date?k.date+' · ':''}${esc(k.category||'')}${k.quantity?' · '+k.quantity+' × '+money(k.unit,k.currency):''}</small><small>Registró ${esc(k.by)}${k.approvedBy?' · '+(k.approval==='Rechazado'?'Rechazó ':'Aprobó ')+esc(k.approvedBy):''}</small><div class="tags">${costTags(k)}</div>${k.rejectReason?`<small>Motivo: ${esc(k.rejectReason)}</small>`:''}</div><div class="actions">${costActions(k)}</div></div>`).join('')||note('Sin costos registrados para este expediente.')),btn('Registrar costo',`newCost('${c.id}')`,true))
    +card('Facturación · asunto '+c.project,invoices.map(i=>invoiceItem(i)).join('')||note('Sin borradores de facturación para este asunto.'));
  }
  else if(panelTab==='honorarios')body=feesTab(c);
  else if(panelTab==='historial')body=history(c.id);
  $('#side-panel').innerHTML=`<div class="panel-pager"><button class="icon-btn" aria-label="Expediente anterior" ${idx<=0?'disabled':''} onclick="panelStep(-1)">‹</button><span>${list.length?idx+1:0} / ${list.length}</span><button class="icon-btn" aria-label="Expediente siguiente" ${idx<0||idx>=list.length-1?'disabled':''} onclick="panelStep(1)">›</button></div><div class="panel-head"><div><span class="eyebrow">${c.id}</span><h2>${esc(c.name)}</h2>${tag(c.status)}</div><div class="panel-head-actions"><button class="icon-btn" title="Copiar ID" aria-label="Copiar ID del expediente" onclick="copyCaseId('${c.id}')">⧉</button><button class="icon-btn" id="panel-close" aria-label="Cerrar panel" onclick="closePanel()">×</button></div></div><div class="panel-strip"><div><small>Cliente</small>${esc(c.client)}</div><div><small>Asunto</small>${asuntoLabel(c.project)}</div></div><div class="tabs" aria-label="Secciones del expediente">${tabsAllowed.map(t=>`<button class="${panelTab===t?'active':''}" aria-pressed="${panelTab===t}" onclick="panelSetTab('${t}')">${panelLabels[t]}</button>`).join('')}</div><div class="panel-content">${body}</div><div class="panel-footer">${btn('Abrir ficha completa →',`closePanel();openCase('${c.id}')`,true)}</div>`;
}
