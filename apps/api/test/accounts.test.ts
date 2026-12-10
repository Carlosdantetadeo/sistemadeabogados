import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api,seedCase,seedDocument} from './support.js';
import {asUser} from '../src/policy.js';

const back='http://localhost:3000/';
test('cuentas con enlace de acceso, portal por cliente y publicaciones visibles',async()=>{
 const x=await setup(),prior=globalThis.fetch;const calls:any[]=[];
 try{
  const {client,caseId}=await seedCase(x);let k=0;const key=()=>`accounts-test-${String(++k).padStart(6,'0')}`;
  // Sin clave secreta de Supabase la cuenta se crea igual y avisa que falta el enlace.
  delete process.env.SUPABASE_SECRET_KEY;
  const plain=await api(x,'post','/users','admin',key()).send({email:'Nueva@Estudio.pe',name:'Nueva Abogada',role:'lawyer',redirectTo:back}).expect(201);
  assert.equal(plain.body.linkStatus,'not_configured');assert.equal(plain.body.user.email,'nueva@estudio.pe');
  await api(x,'post','/users','admin',key()).send({email:'nueva@estudio.pe',name:'Otra',role:'lawyer',redirectTo:back}).expect(409);
  await api(x,'post','/users','admin',key()).send({email:'x@estudio.pe',name:'Mala',role:'lawyer',redirectTo:'https://malicioso.example/'}).expect(422);
  // Con clave: invitación; si ya existe en Supabase Auth, enlace para crear contraseña nueva.
  process.env.SUPABASE_URL='https://ref.supabase.co';process.env.SUPABASE_SECRET_KEY='sb_secret_test';
  globalThis.fetch=(async(url:any,init:any)=>{const body=JSON.parse(init.body);calls.push({url:String(url),body,auth:init.headers.Authorization});
    if(body.type==='invite'&&body.email==='existe@estudio.pe')return new Response(JSON.stringify({code:422,error_code:'email_exists'}),{status:422});
    return new Response(JSON.stringify({action_link:`https://ref.supabase.co/auth/v1/verify?token=t&type=${body.type}&redirect_to=${encodeURIComponent(body.redirect_to)}`}),{status:200});}) as any;
  const staff=await api(x,'post','/users','admin',key()).send({email:'asistente@estudio.pe',name:'Asistente Nueva',role:'assistant',redirectTo:back+'cualquier/ruta'}).expect(201);
  assert.equal(staff.body.linkStatus,'created');assert.match(staff.body.accessLink,/type=invite/);assert.equal(calls[0].body.redirect_to,back);assert.equal(calls[0].auth,'Bearer sb_secret_test');
  assert.match((await api(x,'post','/users','admin',key()).send({email:'existe@estudio.pe',name:'Ya Existe',role:'manager',redirectTo:back}).expect(201)).body.accessLink,/type=recovery/);
  assert.match((await api(x,'post',`/users/${staff.body.user.id}/access-link`,'admin',key()).send({redirectTo:back}).expect(201)).body.accessLink,/^https:\/\//);
  // Gerencia solo da acceso al portal a clientes; abogados no crean cuentas.
  await api(x,'post','/users','manager',key()).send({email:'abogado2@estudio.pe',name:'Abogado',role:'lawyer',redirectTo:back}).expect(403);
  await api(x,'post','/users','lawyer',key()).send({email:'c@cliente.pe',name:'Cliente',role:'client',clientId:client,redirectTo:back}).expect(403);
  await api(x,'post','/users','manager',key()).send({email:'c@cliente.pe',name:'Cliente',role:'client',redirectTo:back}).expect(422);
  const portal=await api(x,'post','/users','manager',key()).send({email:'gerente@cliente.pe',name:'Carla Cliente',role:'client',clientId:client,redirectTo:back}).expect(201);
  await api(x,'post',`/users/${staff.body.user.id}/access-link`,'manager',key()).send({redirectTo:back}).expect(403);
  const accounts=(await api(x,'get',`/clients/${client}/accounts`,'manager').expect(200)).body.items.map((u:any)=>u.email).sort();
  assert.deepEqual(accounts,['client@example.test','gerente@cliente.pe'].sort().filter(e=>accounts.includes(e)));assert.ok(accounts.includes('gerente@cliente.pe'));
  // La cuenta del cliente, sin concesión individual, ve los expedientes de su cliente pero solo lo publicado.
  const row=(await x.db.query('SELECT * FROM users WHERE id=$1',[portal.body.user.id])).rows[0];const s=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,asUser(row),false));
  x.sessions.carla={cookie:`session=${s.session}; csrf=${s.csrf}`,csrf:s.csrf};
  assert.deepEqual((await api(x,'get','/portal/cases','carla').expect(200)).body.items.map((c:any)=>c.id),[caseId]);
  assert.deepEqual((await api(x,'get',`/portal/cases/${caseId}/publications`,'carla').expect(200)).body.items,[]);
  await api(x,'get',`/cases/${caseId}/publications`,'carla').expect(403);
  const audience=(await api(x,'get',`/cases/${caseId}/portal-audience`,'lawyer').expect(200)).body.items.map((a:any)=>a.name);assert.ok(audience.includes('Carla Cliente'));
  await api(x,'get',`/cases/${caseId}/portal-audience`,'assistant').expect(403);
  const act=(await api(x,'post',`/cases/${caseId}/activities`,'lawyer').send({type:'audiencia',title:'Audiencia realizada',description:'Se realizó la audiencia; esperamos la sentencia.',occurredAt:new Date().toISOString()}).expect(201)).body;
  await api(x,'post',`/activities/${act.id}/publications`,'lawyer',key()).send({revisionId:act.revisionId,audienceUserIds:[portal.body.user.id],confirmed:true,version:act.version}).expect(200);
  const {doc:documentId,ver:versionId}=await seedDocument(x,caseId);
  const doc=(await api(x,'get',`/cases/${caseId}/documents`,'lawyer').expect(200)).body.items.find((d:any)=>d.id===documentId);
  const pubDoc=await api(x,'post',`/documents/${documentId}/publications`,'lawyer',key()).send({documentVersionId:versionId,audienceUserIds:[portal.body.user.id],confirmed:true,version:doc.version}).expect(200);
  const seen=(await api(x,'get',`/portal/cases/${caseId}/publications`,'carla').expect(200)).body.items;
  assert.equal(seen.length,2);const text=seen.find((p:any)=>p.title==='Audiencia realizada');assert.equal(text.publicText,'Se realizó la audiencia; esperamos la sentencia.');
  const file=seen.find((p:any)=>p.publishedVersionId===versionId);assert.equal(file.downloadAllowed,true);
  await api(x,'get',`/versions/${versionId}/download`,'carla').expect(200);
  const internalView=(await api(x,'get',`/cases/${caseId}/publications`,'lawyer').expect(200)).body.items;assert.equal(internalView.length,2);assert.deepEqual(internalView[0].audience.map((a:any)=>a.name),['Carla Cliente']);
  await api(x,'post',`/publications/${pubDoc.body.id}/revoke`,'lawyer',key()).send({reason:'Se publicó por error',version:1}).expect(200);
  assert.equal((await api(x,'get',`/portal/cases/${caseId}/publications`,'carla').expect(200)).body.items.length,1);
  await api(x,'get',`/versions/${versionId}/download`,'carla').expect(404);
  // Un expediente en borrador no aparece en el portal.
  await x.db.query("UPDATE cases SET status='draft' WHERE id=$1",[caseId]);assert.deepEqual((await api(x,'get','/portal/cases','carla').expect(200)).body.items,[]);
 }finally{globalThis.fetch=prior;delete process.env.SUPABASE_SECRET_KEY;delete process.env.SUPABASE_URL;await x.close();}
});
