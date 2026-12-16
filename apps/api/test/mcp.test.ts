import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import request from 'supertest';
import {setup,api,seedCase,seedDocument,type Fixture} from './support.js';

const REDIRECT='https://claude.ai/api/mcp/auth_callback';
const raw=(x:Fixture)=>request(x.app.getHttpServer());
/** Flujo completo como lo hace Claude: registro, autorización con PKCE, aprobación en la app y canje del código. */
async function connect(x:Fixture,who='lawyer'){
 const reg=(await raw(x).post('/oauth/register').send({client_name:'Claude',redirect_uris:[REDIRECT],token_endpoint_auth_method:'none'}).expect(201)).body;
 const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
 const auth=await raw(x).get('/oauth/authorize').query({response_type:'code',client_id:reg.client_id,redirect_uri:REDIRECT,code_challenge:challenge,code_challenge_method:'S256',state:'xyz',scope:'leixdei.read'}).expect(302);
 const solicitud=new URL(auth.headers.location).searchParams.get('solicitud')!;
 const info=(await request(x.app.getHttpServer()).get('/auth/mcp/requests/'+solicitud).set('Cookie',x.sessions[who].cookie).expect(200)).body;
 assert.equal(info.clientName,'Claude');assert.equal(info.redirectHost,'claude.ai');
 const ok=(await request(x.app.getHttpServer()).post(`/auth/mcp/requests/${solicitud}/decision`).set('Cookie',x.sessions[who].cookie).set('Origin',process.env.APP_ORIGIN!).set('X-CSRF-Token',x.sessions[who].csrf).send({decision:'approve'}).expect(200)).body;
 const back=new URL(ok.redirect);assert.equal(back.origin+back.pathname,REDIRECT);assert.equal(back.searchParams.get('state'),'xyz');
 const code=back.searchParams.get('code')!;
 const tok=(await raw(x).post('/oauth/token').type('form').send({grant_type:'authorization_code',code,redirect_uri:REDIRECT,client_id:reg.client_id,code_verifier:verifier}).expect(200)).body;
 assert.equal(tok.token_type,'Bearer');assert.ok(tok.refresh_token);
 // el código es de un solo uso
 await raw(x).post('/oauth/token').type('form').send({grant_type:'authorization_code',code,redirect_uri:REDIRECT,client_id:reg.client_id,code_verifier:verifier}).expect(400);
 return {...tok,client_id:reg.client_id};
}
const rpc=(x:Fixture,tokenValue:string,method:string,params:Record<string,unknown>={},id:number=1)=>raw(x).post('/mcp').set('Authorization','Bearer '+tokenValue).set('Accept','application/json, text/event-stream').send({jsonrpc:'2.0',id,method,params});
const call=async(x:Fixture,t:string,name:string,args:Record<string,unknown>={})=>{const r=(await rpc(x,t,'tools/call',{name,arguments:args}).expect(200)).body.result;return {error:r.isError,text:r.content[0].text,data:r.isError?undefined:JSON.parse(r.content[0].text)};};

test('conector MCP: descubrimiento OAuth y rechazo sin token (D07)',async()=>{
 const x=await setup();try{
  const prm=(await raw(x).get('/.well-known/oauth-protected-resource').expect(200)).body;assert.match(prm.resource,/\/mcp$/);
  const as=(await raw(x).get('/.well-known/oauth-authorization-server').expect(200)).body;assert.deepEqual(as.code_challenge_methods_supported,['S256']);assert.ok(as.registration_endpoint);
  const r=await raw(x).post('/mcp').send({jsonrpc:'2.0',id:1,method:'initialize',params:{}}).expect(401);
  assert.match(r.headers['www-authenticate'],/resource_metadata=".*\/.well-known\/oauth-protected-resource"/);
  await raw(x).post('/mcp').set('Authorization','Bearer inventado').send({jsonrpc:'2.0',id:1,method:'ping'}).expect(401);
  // solo Claude o clientes locales pueden registrarse
  await raw(x).post('/oauth/register').send({redirect_uris:['https://evil.example/cb']}).expect(400);
  await raw(x).post('/oauth/register').send({redirect_uris:['http://localhost:33418/callback']}).expect(201);
  // autorizar con un retorno no registrado no redirige a ninguna parte
  const reg=(await raw(x).post('/oauth/register').send({redirect_uris:[REDIRECT]}).expect(201)).body;
  await raw(x).get('/oauth/authorize').query({response_type:'code',client_id:reg.client_id,redirect_uri:'https://claude.ai/otro',code_challenge:'a'.repeat(43),code_challenge_method:'S256'}).expect(400);
  // sin PKCE S256 vuelve a Claude con error
  const bad=await raw(x).get('/oauth/authorize').query({response_type:'code',client_id:reg.client_id,redirect_uri:REDIRECT,code_challenge:'a'.repeat(43),code_challenge_method:'plain'}).expect(302);
  assert.equal(new URL(bad.headers.location).searchParams.get('error'),'invalid_request');
 } finally {await x.close();}
});

test('conector MCP: solo lectura con los permisos de la persona, sin finanzas y auditado',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x,true);await seedDocument(x,caseId);await seedDocument(x,caseId,'financial');
  await api(x,'post',`/cases/${caseId}/activities`,'lawyer').send({type:'escrito',title:'Demanda presentada',description:'Se presentó la demanda.',occurredAt:'2026-12-01T10:00:00-05:00'}).expect(201);
  await x.db.query("UPDATE cases SET judicial_number='00123-2024-0-1801-JR-CI-01' WHERE id=$1",[caseId]);
  // ubicación del expediente en papel: se edita en la ficha y Claude la ve
  const before=(await api(x,'get',`/cases/${caseId}`,'lawyer').expect(200)).body;
  const edited=(await api(x,'patch',`/cases/${caseId}`,'lawyer').send({physicalLocation:'Archivo 2, caja 14',reason:'Ubicar el físico',version:before.version}).expect(200)).body;
  assert.equal(edited.physicalLocation,'Archivo 2, caja 14');
  await api(x,'patch',`/cases/${caseId}`,'lawyer').send({physicalLocation:'x'.repeat(201),reason:'Muy largo',version:edited.version}).expect(400);
  const t=await connect(x,'lawyer');
  const init=(await rpc(x,t.access_token,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}).expect(200)).body.result;
  assert.equal(init.protocolVersion,'2025-06-18');assert.ok(init.capabilities.tools);
  await raw(x).post('/mcp').set('Authorization','Bearer '+t.access_token).send({jsonrpc:'2.0',method:'notifications/initialized'}).expect(202);
  const tools=(await rpc(x,t.access_token,'tools/list').expect(200)).body.result.tools;
  assert.ok(tools.length>=10);assert.ok(tools.every((tool:any)=>tool.annotations.readOnlyHint===true&&tool.annotations.destructiveHint===false));
  // ninguna herramienta escribe ni toca finanzas
  assert.ok(!tools.some((tool:any)=>/crear|registrar|editar|borrar|eliminar|presentar|subir|pago|cobr|honorar|gasto|factur/i.test(tool.name)));
  const found=await call(x,t.access_token,'buscar_expedientes',{texto:'00123-2024-0-1801-JR-CI-01'});assert.equal(found.data.expedientes.length,1);
  const code=found.data.expedientes[0].expediente;
  const summary=await call(x,t.access_token,'resumen_expediente',{expediente:'123-2024-0-1801-jr-ci-1'});
  assert.equal(summary.data.expediente,code);assert.equal(summary.data.ficha?.ubicacionFisica??summary.data.ubicacionFisica,'Archivo 2, caja 14');assert.equal(summary.data.ultimasActuaciones[0].titulo,'Demanda presentada');
  assert.equal(summary.data.documentos.length,1,'el documento financiero no aparece');
  assert.ok(!/amount|monto|honorario|cuota|pago/i.test(summary.text));
  assert.ok((await call(x,t.access_token,'ver_agenda',{})).data.eventos);
  assert.ok((await call(x,t.access_token,'buscar_casos',{})).data.casos.length>=1);
  const cej=await call(x,t.access_token,'leer_reporte_cej',{texto:'EXPEDIENTE : 123-2024-0-1801-jr-ci-1\nJUEZ : Pérez'});assert.equal(cej.data.ficha.numero,'00123-2024-0-1801-JR-CI-01');
  // herramientas inexistentes o de escritura no existen
  assert.equal((await rpc(x,t.access_token,'tools/call',{name:'registrar_actuacion',arguments:{}}).expect(200)).body.error.code,-32602);
  // auditoría de lecturas
  assert.ok((await x.db.query("SELECT 1 FROM audit_events WHERE action='mcp.resumen_expediente' AND case_id=$1",[caseId])).rows.length===1);
  // otra persona sin acceso no ve el expediente
  const other=await connect(x,'otherLawyer');
  await x.db.query("UPDATE case_grants SET revoked_at=now() WHERE case_id=$1 AND user_id=$2",[caseId,x.users.otherLawyer.id]);
  const hidden=await call(x,other.access_token,'ver_expediente',{expediente:code});assert.equal(hidden.error,true);assert.match(hidden.text,/no tienes acceso/);
 } finally {await x.close();}
});

test('conector MCP: el cliente no se conecta; renovar, desconectar y cambio de cuenta cortan el acceso',async()=>{
 const x=await setup();try{
  // un cliente del portal no puede aprobar
  const reg=(await raw(x).post('/oauth/register').send({redirect_uris:[REDIRECT]}).expect(201)).body;
  const auth=await raw(x).get('/oauth/authorize').query({response_type:'code',client_id:reg.client_id,redirect_uri:REDIRECT,code_challenge:'a'.repeat(43),code_challenge_method:'S256'}).expect(302);
  const solicitud=new URL(auth.headers.location).searchParams.get('solicitud');
  await raw(x).get('/auth/mcp/requests/'+solicitud).set('Cookie',x.sessions.client.cookie).expect(403);
  // renovación con rotación
  const t=await connect(x,'manager');
  const r2=(await raw(x).post('/oauth/token').type('form').send({grant_type:'refresh_token',refresh_token:t.refresh_token,client_id:t.client_id}).expect(200)).body;
  await raw(x).post('/oauth/token').type('form').send({grant_type:'refresh_token',refresh_token:t.refresh_token}).expect(400);
  await rpc(x,r2.access_token,'ping').expect(200);
  // la persona ve y corta sus conexiones desde la app
  const list=(await raw(x).get('/auth/mcp/connections').set('Cookie',x.sessions.manager.cookie).expect(200)).body.items;assert.equal(list.length,1);
  await raw(x).post(`/auth/mcp/connections/${list[0].id}/revoke`).set('Cookie',x.sessions.manager.cookie).set('Origin',process.env.APP_ORIGIN!).set('X-CSRF-Token',x.sessions.manager.csrf).send({}).expect(200);
  await rpc(x,r2.access_token,'ping').expect(401);
  // cerrar sesiones de la cuenta (session_version) invalida el conector
  const t3=await connect(x,'lawyer');await rpc(x,t3.access_token,'ping').expect(200);
  await x.db.query('UPDATE users SET session_version=session_version+1 WHERE id=$1',[x.users.lawyer.id]);
  await rpc(x,t3.access_token,'ping').expect(401);
  // solicitudes vencidas o ya usadas no se reutilizan
  await raw(x).get('/auth/mcp/requests/'+randomUUID()).set('Cookie',x.sessions.manager.cookie).expect(410);
 } finally {await x.close();}
});
