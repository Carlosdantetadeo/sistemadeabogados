'use strict';
// Conexión real de «Casos» con la API del estudio (R15). El resto del sitio sigue en modo demostración.
// Acceso: Supabase Auth (correo + contraseña, y MFA TOTP para personal interno) → /auth/supabase/exchange.
// La API crea su propia sesión con cookies; el navegador no guarda tokens de Supabase después del intercambio.
const live={on:sessionStorage.getItem('leixdei-live')==='1',me:null,checked:false,loading:false,error:'',projects:[],total:0,cases:{},users:null,clients:null};
const liveStatus={draft:'Borrador',active:'Activo',suspended:'Suspendido',closed:'Cerrado'},liveKind={personal:'Personal',business:'Empresarial'};
const liveCaseStatus={draft:'Borrador',open:'Abierto',in_progress:'En trámite',suspended:'Suspendido',closed:'Cerrado'};
const liveRoles={manager:'Gerente',superadmin:'Superadministrador',lawyer:'Abogado',assistant:'Asistente',client:'Cliente'};
const liveMode=()=>live.on&&!!live.me;
const liveDirection=()=>['manager','superadmin'].includes(live.me?.user.role);

class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
function csrfToken(){const m=document.cookie.match(/(?:^|;\s*)csrf=([^;]+)/);return m?decodeURIComponent(m[1]):'';}
async function api(path,{method='GET',body,idempotent=false}={}){
  const headers={Accept:'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(method!=='GET'){let t=csrfToken();if(!t){const r=await fetch('/auth/csrf',{credentials:'same-origin'});if(r.ok)t=(await r.json()).csrfToken;}headers['X-CSRF-Token']=t;}
  if(idempotent)headers['Idempotency-Key']=crypto.randomUUID();
  let r;try{r=await fetch(path.startsWith('/auth/')?path:'/api/v1'+path,{method,credentials:'same-origin',headers,body:body===undefined?undefined:JSON.stringify(body)});}
  catch{throw new ApiError(0,'NETWORK','No se pudo contactar con el servidor. Revisa tu conexión.');}
  const data=await r.json().catch(()=>({}));
  if(r.status===401&&!path.startsWith('/auth/')){live.me=null;}
  if(!r.ok)throw new ApiError(r.status,data.code||'ERROR',data.message||'La solicitud no se pudo completar.');
  return data;
}
async function apiAll(path,max=10){let items=[],cursor=null,n=0;do{const sep=path.includes('?')?'&':'?';const page=await api(path+sep+'limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''));items.push(...page.items);cursor=page.nextCursor;if(n===0&&page.totalAuthorized!==undefined)live.total=page.totalAuthorized;}while(cursor&&++n<max);return items;}

// Supabase Auth por REST, sin bibliotecas externas.
let supaConfig=null;
async function supa(path,{method='POST',token,body}={}){
  if(!supaConfig)supaConfig=await api('/auth/supabase/config');
  const headers={apikey:supaConfig.publishableKey,'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
  let r;try{r=await fetch(supaConfig.url+'/auth/v1'+path,{method,headers,body:body?JSON.stringify(body):undefined});}catch{throw new ApiError(0,'NETWORK','No se pudo contactar con el servicio de identidad.');}
  const data=await r.json().catch(()=>({}));
  if(!r.ok){const m=data.error_description||data.msg||data.message||'';throw new ApiError(r.status,data.error_code||data.error||'AUTH',/invalid login credentials/i.test(m)?'Correo o contraseña incorrectos.':/email not confirmed/i.test(m)?'Confirma tu correo antes de entrar.':/invalid totp|invalid.*code/i.test(m)?'Código incorrecto o vencido. Prueba con el código actual.':m||'No se pudo verificar la identidad.');}
  return data;
}
const loginErrors={ACCOUNT_NOT_APPROVED:'Tu cuenta existe en Supabase pero el estudio no la ha habilitado. Pide a superadministración que registre tu correo.',ACCOUNT_DISABLED:'Tu cuenta del estudio está desactivada.',EMAIL_NOT_VERIFIED:'Confirma tu correo en Supabase antes de entrar.',INVALID_ORIGIN:'Este sitio no está autorizado para iniciar sesión en la API (APP_ORIGIN).',SUPABASE_NOT_CONFIGURED:'La API no tiene configurado Supabase Auth.'};
async function liveExchange(accessToken){return api('/auth/supabase/exchange',{method:'POST',body:{accessToken}});}

function liveLogin(){
  modal('Iniciar sesión del estudio',field('Correo','email','email','','required autocomplete="username"')+field('Contraseña','password','password','','required autocomplete="current-password"')+note('Usa tu cuenta de Supabase Auth. El personal interno debe completar MFA con una app de autenticación (Google Authenticator, Authy, 1Password…). La sesión del estudio caduca tras 30 minutos sin actividad.'),async f=>{
    fail('Verificando…');
    try{
      const s=await supa('/token?grant_type=password',{body:{email:f.get('email').trim(),password:f.get('password')}});
      const factors=(s.user?.factors||[]).filter(x=>x.factor_type==='totp'&&x.status==='verified');
      if(factors.length)return liveMfaCode(s.access_token,factors[0].id);
      try{await liveExchange(s.access_token);return liveSignedIn();}
      catch(e){if(e.code==='MFA_REQUIRED')return liveMfaEnroll(s.access_token);throw e;}
    }catch(e){fail(loginErrors[e.code]||e.message);}
  });
  $('#dialog-form button[type=submit]').textContent='Entrar';
}
function liveMfaCode(token,factorId){
  modal('Verificación en dos pasos',field('Código de 6 dígitos','code','text','','required inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"')+note('Abre tu app de autenticación y escribe el código actual de LeixDei.'),async f=>{
    fail('Verificando…');
    try{const c=await supa(`/factors/${factorId}/challenge`,{token});const v=await supa(`/factors/${factorId}/verify`,{token,body:{challenge_id:c.id,code:f.get('code').trim()}});await liveExchange(v.access_token);liveSignedIn();}
    catch(e){fail(loginErrors[e.code]||e.message);}
  });
  $('#dialog-form button[type=submit]').textContent='Verificar';
}
async function liveMfaEnroll(token){
  try{
    const u=await supa('/user',{method:'GET',token});
    for(const x of (u.factors||[]).filter(x=>x.status!=='verified'))await supa('/factors/'+x.id,{method:'DELETE',token}).catch(()=>{});
    const e=await supa('/factors',{token,body:{factor_type:'totp',friendly_name:'LeixDei '+new Date().toISOString().slice(0,16)}});
    modal('Activa la verificación en dos pasos',`<p>El personal del estudio necesita MFA. Escanea este código con tu app de autenticación y escribe el código que muestra.</p><div class="live-qr"><img alt="Código QR para la app de autenticación" src="${esc(e.totp.qr_code)}"></div><p class="live-secret">¿No puedes escanear? Clave: <code>${esc(e.totp.secret)}</code></p>`+field('Código de 6 dígitos','code','text','','required inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"'),async f=>{
      fail('Verificando…');
      try{const c=await supa(`/factors/${e.id}/challenge`,{token});const v=await supa(`/factors/${e.id}/verify`,{token,body:{challenge_id:c.id,code:f.get('code').trim()}});await liveExchange(v.access_token);liveSignedIn();}
      catch(err){fail(loginErrors[err.code]||err.message);}
    });
    $('#dialog-form button[type=submit]').textContent='Activar y entrar';
  }catch(err){fail(loginErrors[err.code]||err.message);}
}
async function liveSignedIn(){closeModal();live.on=true;sessionStorage.setItem('leixdei-live','1');view='proyectos';await liveRefresh();toast('Sesión iniciada. Ves los casos reales del estudio.');}
async function liveLogout(){try{await api('/auth/logout',{method:'POST'});}catch{}live.me=null;live.on=false;sessionStorage.removeItem('leixdei-live');live.projects=[];live.users=live.clients=null;render();toast('Sesión del estudio cerrada.');}
function liveUse(on){live.on=on;sessionStorage.setItem('leixdei-live',on?'1':'0');if(on&&!live.me)return liveLogin();if(on)liveRefresh();else render();}

const liveProject=p=>({id:p.id,code:p.code,name:p.name,client:p.clientName,clientId:p.clientId,kind:liveKind[p.kind]||'',kindRaw:p.kind,company:p.companyName||'',matter:p.matter||'',status:liveStatus[p.status]||p.status,statusRaw:p.status,lead:p.leadName,leadId:p.leadId,partnerId:p.partnerId,version:p.version,live:true});
async function liveRefresh(){
  live.loading=true;live.error='';if(view==='proyectos'||view==='proyecto')render();
  try{
    live.me=await api('/me');live.checked=true;
    live.projects=(await apiAll('/projects?sort=code')).map(liveProject);
  }catch(e){live.checked=true;if(e.status!==401)live.error=e.message;}
  live.loading=false;render();
}
// Con una sesión vigente del estudio, el sitio abre directamente los datos reales.
async function liveCheck(){try{live.me=await api('/me');}catch{live.me=null;}live.checked=true;if(live.me&&sessionStorage.getItem('leixdei-live')!=='0'){live.on=true;return liveRefresh();}if(live.on&&!live.me){live.on=false;sessionStorage.removeItem('leixdei-live');}render();}

function liveBar(){
  if(role==='client')return '';
  const who=live.me?`${esc(live.me.user.name)} · ${liveRoles[live.me.user.role]||live.me.user.role}`:'';
  const src=`<div class="live-switch" role="group" aria-label="Origen de los datos"><button class="${live.on?'':'active'}" aria-pressed="${!live.on}" onclick="liveUse(false)">Demostración</button><button class="${live.on?'active':''}" aria-pressed="${live.on}" onclick="liveUse(true)">Estudio (datos reales)</button></div>`;
  const state=liveMode()?`<span class="live-dot on" aria-hidden="true"></span><span><b>Conectado</b> · ${who}</span>${btn('Actualizar','liveRefresh()',true)}${btn('Cerrar sesión','liveLogout()',true)}`
    :live.me?`<span class="live-dot on" aria-hidden="true"></span><span>Sesión activa como ${who}. Estás viendo datos de demostración.</span>`
    :`<span class="live-dot" aria-hidden="true"></span><span>Datos ficticios de demostración.</span>${btn('Iniciar sesión del estudio','liveLogin()',true)}`;
  return `<section class="live-bar" aria-label="Conexión con el estudio">${src}<div class="live-state">${state}</div></section>${live.on&&live.error?`<div class="note live-error" role="alert">${esc(live.error)}</div>`:''}${liveMode()&&live.loading?note('Cargando casos del estudio…'):''}`;
}
const liveCanCreate=()=>liveMode()&&(liveDirection()||live.me.user.role==='lawyer');

// Nuevo caso real. Socio y abogado líder salen de las cuentas del estudio (solo superadministración puede listarlas).
async function liveNewProject(kind){
  if(!liveCanCreate())return toast('Tu perfil no puede crear casos.');
  try{
    if(!live.clients)live.clients=await apiAll('/clients/lookup');
    if(!live.users&&live.me.user.role==='superadmin')live.users=(await apiAll('/users')).filter(u=>u.active);
  }catch(e){return toast(e.message);}
  const people=live.users||[live.me.user];
  const partners=people.filter(u=>['manager','superadmin'].includes(u.role)),leads=people.filter(u=>u.role==='lawyer');
  const opts=(xs,empty)=>xs.length?xs.map(u=>`<option value="${u.id}">${esc(u.name)}</option>`).join(''):`<option value="">${empty}</option>`;
  const clientOpts=live.clients.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
  modal('Nuevo caso · estudio',field('Nombre del caso','name','text','','required maxlength="200"')+
    `<label>Cliente<select name="clientId" onchange="$('#live-new-client').hidden=this.value!=='new'">${clientOpts}${liveDirection()?'<option value="new">+ Registrar cliente nuevo…</option>':''}</select></label>`+
    `<div id="live-new-client" class="live-sub" ${live.clients.length||!liveDirection()?'hidden':''}>${field('Nombre o razón social del cliente','clientName')}<label>Tipo de cliente<select name="clientType"><option value="person">Persona</option><option value="company">Empresa</option></select></label></div>`+
    `<label>Tipo de caso<select name="kind" onchange="$('#live-company').hidden=this.value!=='business'"><option value="personal" ${kind!=='business'?'selected':''}>Personal</option><option value="business" ${kind==='business'?'selected':''}>Empresarial</option></select></label>`+
    `<div id="live-company" ${kind==='business'?'':'hidden'}>${field('Empresa','companyName','text','','maxlength="200"')}</div>`+select('Materia','matter',matters)+
    `<label>Socio responsable<select name="partnerId" required>${opts(partners,'Sin gerente disponible')}</select></label><label>Abogado líder<select name="leadId" required>${opts(leads,'Sin abogados en el estudio')}</select></label>`+
    note('El caso se crea en borrador con la revisión de conflictos pendiente. Gerencia la resuelve desde la ficha para activarlo.'),async f=>{
      const b={name:f.get('name').trim(),kind:f.get('kind'),matter:f.get('matter'),partnerId:f.get('partnerId'),leadId:f.get('leadId')};
      if(b.kind==='business'){b.companyName=(f.get('companyName')||'').trim();if(!b.companyName)return fail('Indica la empresa del caso empresarial.');}
      if(!b.partnerId)return fail('El estudio no tiene un socio responsable (gerente o superadministrador) activo.');
      if(!b.leadId)return fail('El estudio aún no tiene cuentas de abogado. Superadministración debe registrar al menos una.');
      let clientId=f.get('clientId');
      try{
        if(!clientId||clientId==='new'){const n=(f.get('clientName')||'').trim();if(!n)return fail('Indica el cliente.');const c=await api('/clients',{method:'POST',body:{name:n,type:f.get('clientType')}});live.clients=null;clientId=c.id;}
        const p=await api('/projects',{method:'POST',body:{...b,clientId}});
        closeModal();await liveRefresh();openProject(p.id);toast('Caso '+p.code+' creado en borrador');
      }catch(e){fail(e.message);}
    });
}

function liveProjectDetail(){
  const p=live.projects.find(p=>p.id===selectedProject);
  if(!p)return page('Contenido no disponible','No tienes acceso vigente a este caso.',btn('Volver a casos',"go('proyectos')",true));
  const cs=live.cases[p.id];if(cs===undefined){live.cases[p.id]=null;apiAll(`/projects/${p.id}/cases`).then(xs=>{live.cases[p.id]=xs;}).catch(e=>{live.cases[p.id]={error:e.message};}).finally(()=>{if(view==='proyecto')render();});}
  const list=cs===undefined||cs===null?note('Cargando expedientes…'):cs.error?`<div class="note live-error">${esc(cs.error)}</div>`:cs.length?cs.map(c=>`<div class="list-item"><div class="grow"><b>${esc(c.code)} · ${esc(c.title)}</b><small>${esc(c.type||'')}${c.stage?' · '+esc(c.stage):''}${c.nextAction?' · Próximo: '+esc(c.nextAction):''}</small></div>${tag(liveCaseStatus[c.status]||c.status)}</div>`).join(''):note('Este caso aún no tiene expedientes.');
  const edit=liveDirection()||live.me.user.id===p.leadId;
  const actions=(edit?btn('Editar tipo y materia',`liveEditProject('${p.id}')`,true):'')+(liveDirection()&&p.statusRaw==='draft'?btn('Revisar conflictos y activar',`liveActivate('${p.id}')`):'');
  return page(esc(p.name),`${esc(p.code)} · ${esc(p.client)} · datos reales del estudio`,card('Ficha del caso',`<div class="meta-grid"><div><small>Cliente</small>${esc(p.client)}</div><div><small>Tipo de caso</small>${kindTag(p)}${p.company?`<small class="fee-sub">${esc(p.company)}</small>`:''}</div><div><small>Materia</small>${esc(p.matter||'Sin materia')}</div><div><small>Estado</small>${tag(p.status,p.statusRaw==='draft'?'gold':'')}</div><div><small>Abogado líder</small>${esc(p.lead)}</div><div><small>Código</small>${esc(p.code)}</div></div>`,actions)+card('Expedientes del caso',list),btn('← Volver a casos',"go('proyectos')",true));
}
function liveEditProject(id){
  const p=live.projects.find(p=>p.id===id);
  modal('Editar caso · '+esc(p.name),`<label>Tipo de caso<select name="kind" onchange="$('#live-company').hidden=this.value!=='business'"><option value="personal" ${p.kindRaw==='personal'?'selected':''}>Personal</option><option value="business" ${p.kindRaw==='business'?'selected':''}>Empresarial</option></select></label><div id="live-company" ${p.kindRaw==='business'?'':'hidden'}>${field('Empresa','companyName','text',p.company,'maxlength="200"')}</div><label>Materia<select name="matter">${[...new Set([p.matter,...matters].filter(Boolean))].map(m=>`<option ${m===p.matter?'selected':''}>${esc(m)}</option>`).join('')}</select></label>`+reason(),async f=>{
    const b={kind:f.get('kind'),matter:f.get('matter'),reason:f.get('reason').trim(),version:p.version};
    if(b.kind==='business'){b.companyName=(f.get('companyName')||'').trim();if(!b.companyName)return fail('Indica la empresa del caso empresarial.');}
    try{await api('/projects/'+id,{method:'PATCH',body:b});closeModal();await liveRefresh();toast('Caso actualizado');}
    catch(e){fail(e.code==='VERSION_CONFLICT'||e.status===409?'Otra persona cambió el caso. Actualiza e inténtalo de nuevo.':e.message);}
  });
}
function liveActivate(id){
  const p=live.projects.find(p=>p.id===id);
  modal('Revisión de conflictos · '+esc(p.name),`<label>Resultado<select name="result"><option value="clear">Sin coincidencias</option><option value="resolved">Coincidencia resuelta con motivo</option></select></label>`+reason()+note('La ausencia de coincidencias no es una conclusión jurídica automática. Al confirmar, el caso pasa a activo y ya admite expedientes.')+check('Revisé las coincidencias y las funciones del caso.'),async f=>{
    try{
      await api(`/projects/${id}/conflict-reviews`,{method:'POST',body:{result:f.get('result'),reason:f.get('reason').trim(),version:p.version}});
      const fresh=await api('/projects/'+id);
      await api('/projects/'+id,{method:'PATCH',body:{status:'active',reason:'Activación tras revisión de conflictos: '+f.get('reason').trim(),version:fresh.version}});
      closeModal();await liveRefresh();toast('Caso activado');
    }catch(e){fail(e.message);}
  });
}
// Cabecera y aviso superior: acceso visible desde cualquier pantalla y estado claro de qué es real.
const demoBanner=document.querySelector('.demo-banner')?.innerHTML||'';
function liveChrome(){
  const head=document.querySelector('.head-actions');if(!head)return;
  let box=document.getElementById('live-head');if(!box){box=document.createElement('div');box.id='live-head';box.className='live-head';head.prepend(box);}
  box.innerHTML=liveMode()?`<span class="live-dot on" aria-hidden="true"></span><span class="live-who">${esc(live.me.user.name)}</span><button class="button secondary" onclick="liveLogout()">Salir</button>`
    :live.me?`<button class="button" onclick="liveUse(true);go('proyectos')">Ver datos reales</button>`
    :`<button class="button" onclick="liveLogin()">Entrar al estudio</button>`;
  const banner=document.querySelector('.demo-banner');if(!banner)return;
  banner.classList.toggle('live',liveMode());
  banner.innerHTML=liveMode()?`ESTUDIO CONECTADO <span>Casos con datos reales · Las demás pantallas siguen con datos de demostración</span>`:demoBanner;
}
const renderDemo=render;
render=function(){renderDemo();liveChrome();};
liveCheck();
