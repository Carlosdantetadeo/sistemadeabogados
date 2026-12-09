'use strict';
// Barra lateral agrupada: la cartera (clientes, casos, expedientes) va primero y siempre visible;
// el resto se agrupa en secciones plegables para no saturar la navegación.
const navGroups=[
 {id:'cartera',label:'Cartera',items:['clientes','proyectos','expedientes'],fixed:true},
 {id:'dia',label:'Mi día',items:['inicio','agenda','plazos','casillas','documentos']},
 {id:'finanzas',label:'Finanzas',items:['resumen','finanzas']},
 {id:'admin',label:'Administración',items:['auditoria','importacion','usuarios','configuracion','ia','sesion']}];
const navOpen={};
const navActive=id=>view===id||view==='proyecto'&&id==='proyectos'||view==='expediente'&&id==='expedientes'||view==='cliente'&&id==='clientes';
const navButton=([id,l])=>`<button class="nav ${navActive(id)?'active':''}" onclick="go('${id}')" ${navActive(id)?'aria-current="page"':''}>${l}</button>`;
function navToggle(g){const grp=navGroups.find(x=>x.id===g),has=grp.items.some(navActive);navOpen[g]=!(navOpen[g]??has);render();}
function navHTML(items){
  if(role==='client')return items.map(navButton).join('');
  const byId=Object.fromEntries(items.map(i=>[i[0],i]));
  return navGroups.map(g=>{
    const xs=g.items.filter(id=>byId[id]).map(id=>byId[id]);if(!xs.length)return '';
    const open=g.fixed||(navOpen[g.id]??xs.some(([id])=>navActive(id)));
    const head=g.fixed?`<div class="nav-group-label">${g.label}</div>`:`<button class="nav-group" aria-expanded="${open}" aria-controls="nav-${g.id}" onclick="navToggle('${g.id}')"><span>${g.label}</span><span class="nav-caret" aria-hidden="true">${open?'▾':'▸'}</span></button>`;
    return `<div class="nav-section${g.fixed?' primary':''}">${head}<div id="nav-${g.id}" ${open?'':'hidden'}>${xs.map(navButton).join('')}</div></div>`;
  }).join('');
}
// La primera pintura ocurre en unificado.js antes de cargar este archivo: se vuelve a pintar ya agrupada.
render();
