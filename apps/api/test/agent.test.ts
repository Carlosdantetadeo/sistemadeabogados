import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,api,seedCase,type Fixture} from './support.js';
import {Agent,type Llm,maskNumbers,chooseWithoutAI,cost} from '../src/agent.js';
import {forSpeech,integerWords} from '../src/agent-words.js';
import {hideClientNames,collectClientNames,azureTranscriber,azureSynthesizer} from '../src/agent-speech.js';
import {limaToday} from '../src/finance-views.js';

/** Respuesta simulada de Claude (sin red ni costo). */
const reply=(content:any[],stop:'tool_use'|'end_turn'|'refusal'='end_turn'):any=>({id:'msg_'+randomUUID(),type:'message',role:'assistant',model:'claude-haiku-5-5',content,stop_reason:stop,stop_sequence:null,usage:{input_tokens:1000,output_tokens:100,cache_read_input_tokens:3000,cache_creation_input_tokens:0}});
const use=(name:string,input:object)=>({type:'tool_use',id:'toolu_'+randomUUID().slice(0,8),name,input});
const say=(text:string)=>({type:'text',text,citations:null});
function withAgent(x:Fixture,deps:ConstructorParameters<typeof Agent>[2]){(x.runtime as any).agent=new Agent(x.db,x.runtime,deps);}
/** Guion: cada llamada a Claude devuelve la siguiente respuesta y guarda lo que recibió. */
function script(...steps:Array<(p:any)=>any>){const calls:any[]=[];const llm:Llm=async p=>{calls.push(structuredClone(p));const s=steps[Math.min(calls.length-1,steps.length-1)]!;return s(p);};return {llm,calls};}
const ask=(x:Fixture,who:string,body:object)=>api(x,'post','/agent',who).send(body);

async function seedFees(x:Fixture,caseId:string){
 const a=randomUUID(),i=randomUUID();const past=new Date(Date.parse(limaToday())-10*86400000).toISOString().slice(0,10);
 await x.db.query("INSERT INTO fee_agreements(id,firm_id,case_id,currency,fixed_amount,status,created_by) VALUES($1,$2,$3,'PEN',1000,'agreed',$4)",[a,x.firm,caseId,x.users.manager.id]);
 await x.db.query("INSERT INTO fee_installments(id,firm_id,fee_agreement_id,kind,due_on,amount,status,registered_by) VALUES($1,$2,$3,'cuota',$4,1000,'partial',$5)",[i,x.firm,a,past,x.users.manager.id]);
 await x.db.query("INSERT INTO fee_receipts(id,firm_id,fee_agreement_id,installment_id,amount,currency,date,reference,registered_by) VALUES($1,$2,$3,$4,400,'PEN',$5,'Abono 1',$6)",[randomUUID(),x.firm,a,i,limaToday(),x.users.manager.id]);
}

test('agente del propietario: solo superadmin y gerencia, con sesión y CSRF (D10)',async()=>{
 const x=await setup();try{
  withAgent(x,{llm:script(()=>reply([say('Hola.')])).llm});
  for(const who of ['lawyer','assistant','client'])await ask(x,who,{pregunta:'¿Cuánto nos deben?'}).expect(403);
  await api(x,'get','/agent','manager').expect(405);
  const {default:request}=await import('supertest');
  await request(x.app.getHttpServer()).post('/api/v1/agent').send({pregunta:'hola'}).expect(401);
  // sin token CSRF la mutación se rechaza
  await request(x.app.getHttpServer()).post('/api/v1/agent').set('Cookie',x.sessions.manager.cookie).set('Origin',process.env.APP_ORIGIN!).send({pregunta:'hola'}).expect((r)=>assert.ok([401,403].includes(r.status)));
  await ask(x,'manager',{}).expect(422);
  await ask(x,'admin',{pregunta:'¿Cómo vamos?'}).expect(200);
  // /agenda sigue siendo la agenda del contrato, no el agente
  await api(x,'get','/agenda?from=2026-12-01&to=2026-12-31','manager').expect(200);
 } finally {await x.close();}
});

test('agente: Claude encadena herramientas, las cifras salen de la app, se audita y se registra sin cifras',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x,true);await seedFees(x,caseId);
  const code=(await x.db.query('SELECT code FROM cases WHERE id=$1',[caseId])).rows[0].code;
  const s=script(
   ()=>reply([use('buscar_expedientes',{texto:'Cliente prueba'})],'tool_use'),
   ()=>reply([say('Reviso sus finanzas.'),use('finanzas_expediente',{expediente:code})],'tool_use'),
   ()=>reply([say('El expediente del Cliente prueba tiene un saldo de S/ 600.00, todo vencido, al 29 de diciembre.')]));
  withAgent(x,{llm:s.llm});
  const r=(await ask(x,'manager',{pregunta:'¿Cuánto nos debe el Cliente prueba? Su DNI es 45678912',historial:[{rol:'usuario',texto:'Hola'},{rol:'agente',texto:'Hola, ¿qué necesitas?'}]}).expect(200)).body;
  assert.equal(r.modo,'ia');assert.equal(r.modelo,'claude-haiku-5-5');
  assert.deepEqual(r.herramientas,['buscar_expedientes','finanzas_expediente']);
  assert.match(r.texto,/S\/ 600\.00/);
  assert.match(r.voz,/seiscientos soles/);assert.doesNotMatch(r.voz,/S\//);
  // la tarjeta la arma la herramienta con las lecturas de Finanzas, no el modelo
  const card=r.tarjetas.find((t:any)=>t.titulo===`Finanzas de ${code}`);assert.ok(card);
  assert.deepEqual(card.cifras.slice(0,4).map((c:any)=>[c.label,c.valor]),[['Honorarios pactados','S/ 1,000.00'],['Cobrado','S/ 400.00'],['Saldo','S/ 600.00'],['Vencido','S/ 600.00']]);
  assert.equal(card.cifras[3].alerta,true);
  // lo que recibió Claude: prompt y herramientas en caché, esfuerzo bajo, fecha de hoy, historial y resultados de herramientas
  assert.equal(s.calls.length,3);const first=s.calls[0];
  assert.equal(first.model,'claude-haiku-5-5');assert.deepEqual(first.output_config,{effort:'low'});
  assert.deepEqual(first.system[0].cache_control,{type:'ephemeral'});assert.deepEqual(first.tools.at(-1).cache_control,{type:'ephemeral'});
  assert.ok(first.tools.some((t:any)=>t.name==='resumen_financiero'));assert.ok(!first.tools.some((t:any)=>t.name==='leer_reporte_cej'));
  assert.deepEqual(first.messages.slice(0,2).map((m:any)=>m.role),['user','assistant']);
  assert.match(first.messages.at(-1).content,new RegExp(`Hoy es .*\\(${limaToday()}\\)`));
  const toolResult=s.calls[2].messages.at(-1).content[0];assert.equal(toolResult.type,'tool_result');assert.match(toolResult.content,/S\/ 600\.00/);
  assert.match(s.calls[1].messages.at(-1).content[0].content,new RegExp(code));
  // auditoría por herramienta (la financiera marcada como económica)
  const audits=(await x.db.query("SELECT action,economic,case_id FROM audit_events WHERE action LIKE 'agent.%' ORDER BY occurred_at")).rows;
  assert.deepEqual(audits.map(a=>a.action),['agent.buscar_expedientes','agent.finanzas_expediente']);
  assert.equal(audits[1].economic,true);assert.equal(audits[1].case_id,caseId);
  // registro: pregunta con el DNI tapado, herramientas, tokens y costo; sin cifras de la respuesta
  const q=(await x.db.query('SELECT * FROM agent_queries WHERE id=$1',[r.consulta])).rows[0];
  assert.match(q.question,/\[número\]/);assert.doesNotMatch(q.question,/45678912/);
  assert.deepEqual(q.tools,['buscar_expedientes','finanzas_expediente']);assert.equal(q.steps,3);assert.equal(q.input_tokens,3000);assert.equal(q.cache_read_tokens,9000);
  assert.equal(Number(q.cost_usd),Number(cost('claude-haiku-5-5',{input:3000,output:300,cacheRead:9000,cacheWrite:0})!.toFixed(6)));
  assert.equal(JSON.stringify(q).includes('600'),false);
 } finally {await x.close();}
});

test('agente: errores de herramienta vuelven a Claude, tope de rondas y negativa',async()=>{
 const x=await setup();try{
  // expediente inexistente → resultado con is_error, y Claude responde
  const s=script(()=>reply([use('finanzas_expediente',{expediente:'EXP-NO-EXISTE'})],'tool_use'),()=>reply([say('No encontré ese expediente.')]));
  withAgent(x,{llm:s.llm});
  const r=(await ask(x,'manager',{pregunta:'¿Y el EXP-NO-EXISTE?'}).expect(200)).body;
  assert.equal(r.texto,'No encontré ese expediente.');
  const tr=s.calls[1].messages.at(-1).content[0];assert.equal(tr.is_error,true);assert.match(tr.content,/No encontré/);
  // un modelo que pide herramientas sin parar se corta: la última ronda va sin herramientas
  const loop=script(p=>p.tool_choice.type==='none'?reply([say('Resumen final.')]):reply([use('resumen_cartera',{})],'tool_use'));
  withAgent(x,{llm:loop.llm});
  const l=(await ask(x,'manager',{pregunta:'Dame todo'}).expect(200)).body;
  assert.equal(loop.calls.length,6);assert.equal(loop.calls[5].tool_choice.type,'none');assert.equal(l.texto,'Resumen final.');
  assert.equal(l.tarjetas.length,1);
  // negativa del modelo
  withAgent(x,{llm:script(()=>reply([],'refusal')).llm});
  assert.match((await ask(x,'manager',{pregunta:'x'}).expect(200)).body.texto,/No puedo responder eso/);
  // falla de la API de Claude → 502 y queda registrada como error
  withAgent(x,{llm:async()=>{throw Object.assign(new Error('overloaded'),{status:529});}});
  await ask(x,'manager',{pregunta:'¿Cómo vamos?'}).expect(502);
  assert.equal((await x.db.query("SELECT count(*)::int n FROM agent_queries WHERE result='error'")).rows[0].n,1);
 } finally {await x.close();}
});

test('agente: sin IA responde por palabras clave con las herramientas del propietario',async()=>{
 const x=await setup();const saved=process.env.ANTHROPIC_API_KEY;delete process.env.ANTHROPIC_API_KEY;try{
  const {caseId}=await seedCase(x,true);await seedFees(x,caseId);
  withAgent(x,{});
  const r=(await ask(x,'manager',{pregunta:'¿Cuánto nos deben en cuotas vencidas?'}).expect(200)).body;
  assert.equal(r.modo,'sin_ia');assert.deepEqual(r.herramientas,['cuotas_por_cobrar']);assert.equal(r.tarjetas[0].titulo,'Cuotas vencidas');
  assert.match(r.texto,/S\/ 600\.00/);assert.ok(r.aviso);
  const none=(await ask(x,'manager',{pregunta:'¿Va a llover?'}).expect(200)).body;assert.equal(none.herramientas.length,0);assert.match(none.texto,/resumen financiero/);
  // aunque haya IA, el selector «sin_ia» la apaga
  const s=script(()=>reply([say('no debería llamarse')]));withAgent(x,{llm:s.llm});
  await api(x,'post','/agent/config','admin').send({modelo:'sin_ia'}).expect(200);
  assert.equal((await ask(x,'manager',{pregunta:'resumen financiero'}).expect(200)).body.modo,'sin_ia');assert.equal(s.calls.length,0);
 } finally {if(saved!==undefined)process.env.ANTHROPIC_API_KEY=saved;await x.close();}
});

test('agente: valoración, uso, selector de modelo y voz',async()=>{
 const x=await setup();try{
  const s=script(()=>reply([say('Listo.')]));withAgent(x,{llm:s.llm});
  const r=(await ask(x,'manager',{pregunta:'¿Cómo vamos?'}).expect(200)).body;
  await api(x,'post','/agent/feedback','manager').send({consulta:r.consulta,valoracion:-1,comentario:'Faltó el detalle, llamar al 987654321'}).expect(200);
  await api(x,'post','/agent/feedback','admin').send({consulta:r.consulta,valoracion:1}).expect(404); // solo las propias
  await api(x,'post','/agent/feedback','manager').send({consulta:r.consulta,valoracion:5}).expect(422);
  const u=(await api(x,'get','/agent/usage?dias=7','manager').expect(200)).body;
  assert.equal(u.resumen.total,1);assert.equal(u.resumen.negativas,1);assert.equal(u.preguntas[0].revisar,true);assert.match(u.preguntas[0].comentario,/\[número\]/);
  assert.equal(u.puedeCambiarModelo,false);assert.equal(u.modelo,'claude-haiku-5-5');
  await api(x,'get','/agent/usage','lawyer').expect(403);
  // solo superadmin cambia el modelo; el siguiente pedido ya lo usa, sin publicar
  await api(x,'post','/agent/config','manager').send({modelo:'claude-sonnet-5-5'}).expect(403);
  await api(x,'post','/agent/config','admin').send({modelo:'gpt-5'}).expect(422);
  await api(x,'post','/agent/config','admin').send({modelo:'claude-sonnet-5-5'}).expect(200);
  await ask(x,'manager',{pregunta:'¿Cómo vamos?'}).expect(200);assert.equal(s.calls.at(-1).model,'claude-sonnet-5-5');
  assert.equal((await x.db.query("SELECT count(*)::int n FROM audit_events WHERE action='agent.config'")).rows[0].n,1);
  // audio: sin Azure se pide escribir; con transcriptor la pregunta sale del audio y lleva los nombres del equipo como frases
  const audio={datos:Buffer.alloc(400,1).toString('base64'),tipo:'audio/wav'};
  const saved={k:process.env.AZURE_SPEECH_KEY,r:process.env.AZURE_SPEECH_REGION};delete process.env.AZURE_SPEECH_KEY;delete process.env.AZURE_SPEECH_REGION;
  try{assert.match((await ask(x,'manager',{audio}).expect(503)).body.message,/Escribe la pregunta/);}finally{if(saved.k!==undefined)process.env.AZURE_SPEECH_KEY=saved.k;if(saved.r!==undefined)process.env.AZURE_SPEECH_REGION=saved.r;}
  let phrases:string[]=[],mime='';withAgent(x,{llm:s.llm,transcribe:async(_a,m,p)=>{phrases=p;mime=m;return '¿Cuánto cobramos este mes?';}});
  const v=(await ask(x,'manager',{audio}).expect(200)).body;assert.equal(v.pregunta,'¿Cuánto cobramos este mes?');assert.ok(phrases.includes('manager'));assert.equal(mime,'audio/wav');
  assert.equal((await x.db.query('SELECT by_voice FROM agent_queries ORDER BY created_at DESC LIMIT 1')).rows[0].by_voice,true);
  await ask(x,'manager',{audio:{...audio,tipo:'audio/webm;codecs=opus'}}).expect(200);
  await ask(x,'manager',{audio:{...audio,tipo:'audio/mp4'}}).expect(422); // la app convierte el MP4 del iPhone a WAV antes de enviarlo
  await ask(x,'manager',{audio:{datos:'abc',tipo:'audio/wav'}}).expect(422);
  await ask(x,'manager',{audio:{datos:Buffer.alloc(400).toString('base64'),tipo:'text/html'}}).expect(422);
 } finally {await x.close();}
});

test('agente: cifras en palabras, números tapados y reglas sin IA',()=>{
 assert.equal(forSpeech('Saldo de S/ 12,500.50.'),'Saldo de doce mil quinientos soles con cincuenta céntimos.');
 assert.equal(forSpeech('S/ 1.00 y US$ 21,000.00'),'un sol y veintiún mil dólares');
 assert.equal(forSpeech('S/ 1,000,000.00'),'un millón de soles');
 assert.equal(forSpeech('avance de 63.5 %'),'avance de 63.5 por ciento');
 assert.equal(integerWords(1999),'mil novecientos noventa y nueve');assert.equal(integerWords(100),'cien');assert.equal(integerWords(101),'ciento uno');
 assert.equal(maskNumbers('DNI 45678912 y tel 987 654 321, EXP-2026-089'),'DNI [número] y tel [número], EXP-2026-089');
 assert.deepEqual(chooseWithoutAI('¿Qué cuotas están vencidas?'),{tool:'cuotas_por_cobrar',args:{solo_vencidas:true}});
 assert.equal(chooseWithoutAI('¿Cuánto cobramos este mes?')?.tool,'resumen_financiero');
 assert.equal(chooseWithoutAI('¿Quién está más cargado del equipo?')?.tool,'carga_del_equipo');
 assert.equal(chooseWithoutAI('¿Qué audiencias hay esta semana?')?.tool,'ver_agenda');
 assert.equal(chooseWithoutAI('cuéntame un chiste'),null);
});

test('agente: voz de Azure sin nombres de clientes, respaldo si falla y sin audio si no se pide',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x,true);await seedFees(x,caseId);
  await x.db.query("UPDATE clients SET name='Juan Quispe Mamani'");
  const code=(await x.db.query('SELECT code FROM cases WHERE id=$1',[caseId])).rows[0].code;
  const s=script(()=>reply([use('cuotas_por_cobrar',{solo_vencidas:true})],'tool_use'),()=>reply([say(`Juan Quispe Mamani debe S/ 600.00 del ${code}. Hay que llamar a Quispe esta semana.`)]));
  const spoken:string[]=[];
  withAgent(x,{llm:s.llm,speak:async t=>{spoken.push(t);return Buffer.from('ID3-mp3-falso');}});
  const r=(await ask(x,'manager',{pregunta:'¿Quién debe?',voz:true}).expect(200)).body;
  // pantalla con el nombre; voz y audio sin él
  assert.match(r.texto,/Juan Quispe Mamani/);
  assert.doesNotMatch(r.voz,/Quispe|Mamani|Juan/);assert.match(r.voz,/^El cliente debe seiscientos soles/);assert.match(r.voz,/llamar al cliente/);
  assert.equal(spoken.length,1);assert.equal(spoken[0],r.voz);
  assert.deepEqual(r.audio,{tipo:'audio/mpeg',datos:Buffer.from('ID3-mp3-falso').toString('base64')});
  // sin «voz» no se genera audio (no se gasta Azure)
  const s2=script(()=>reply([say('Listo.')]));withAgent(x,{llm:s2.llm,speak:async t=>{spoken.push(t);return Buffer.from('x');}});
  const quiet=(await ask(x,'manager',{pregunta:'¿Cómo vamos?'}).expect(200)).body;assert.equal(quiet.audio,undefined);assert.equal(spoken.length,1);
  // si Azure falla, la respuesta llega igual con aviso y la app usa la voz local
  withAgent(x,{llm:s2.llm,speak:async()=>{throw new Error('TTS 503');}});
  const fail=(await ask(x,'manager',{pregunta:'¿Cómo vamos?',voz:true}).expect(200)).body;assert.equal(fail.audio,undefined);assert.match(fail.aviso,/voz del equipo/);
 } finally {await x.close();}
});

test('agente: ocultar nombres de clientes en lo hablado',()=>{
 const names=collectClientNames({cuotas:[{cliente:'Juan Quispe Mamani'},{cliente:'Constructora Andina SAC'}],caso:{cliente:'José Ñahui'}},new Set());
 assert.deepEqual([...names].sort(),['Constructora Andina SAC','José Ñahui','Juan Quispe Mamani']);
 assert.equal(hideClientNames('Juan Quispe Mamani debe. Llama a Quispe.',names),'El cliente debe. Llama al cliente.');
 assert.equal(hideClientNames('el señor Quispe y la empresa Andina pagaron',names),'El cliente y la empresa el cliente pagaron');
 assert.equal(hideClientNames('el expediente de jose ñahui sigue',names),'el expediente del cliente sigue');
 assert.equal(hideClientNames('Constructora Andina SAC no debe nada',names),'El cliente no debe nada');
 // no tapa palabras comunes ni partes de otras palabras
 assert.equal(hideClientNames('La SAC de Lima y Quispelandia',new Set(['Lima Servicios SAC','Juan Quispe'])),'La SAC de Lima y Quispelandia');
 assert.equal(hideClientNames('Sin clientes aquí',new Set()),'Sin clientes aquí');
});

test('agente: pedidos a Azure Speech (sin red)',async()=>{
 const saved={k:process.env.AZURE_SPEECH_KEY,r:process.env.AZURE_SPEECH_REGION,v:process.env.AZURE_SPEECH_VOICE},realFetch=globalThis.fetch;
 process.env.AZURE_SPEECH_KEY='clave-prueba';process.env.AZURE_SPEECH_REGION='EastUS';delete process.env.AZURE_SPEECH_VOICE;
 const calls:{url:string;init:any}[]=[];
 globalThis.fetch=(async(url:any,init:any)=>{calls.push({url:String(url),init});return String(url).includes('tts.speech')?new Response(Buffer.from('mp3'),{status:200}):new Response(JSON.stringify({combinedPhrases:[{text:'¿Cuánto nos deben?'}]}),{status:200});}) as any;
 try{
  const text=await azureTranscriber()!(Buffer.from('RIFF'),'audio/wav',['LeixDei','María']);
  assert.equal(text,'¿Cuánto nos deben?');
  assert.equal(calls[0]!.url,'https://eastus.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15');
  assert.equal(calls[0]!.init.headers['Ocp-Apim-Subscription-Key'],'clave-prueba');
  const form=calls[0]!.init.body as FormData;assert.deepEqual(JSON.parse(String(form.get('definition'))),{locales:['es-PE'],profanityFilterMode:'None',phraseList:{phrases:['LeixDei','María']}});
  assert.equal((form.get('audio') as File).type,'audio/wav');
  const mp3=await azureSynthesizer()!('Saldo de seiscientos soles & <nada> más');
  assert.equal(mp3.toString(),'mp3');
  const tts=calls[1]!;assert.equal(tts.url,'https://eastus.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(tts.init.headers['X-Microsoft-OutputFormat'],'audio-24khz-48kbitrate-mono-mp3');assert.equal(tts.init.headers['Content-Type'],'application/ssml+xml');
  assert.match(tts.init.body,/name='es-PE-CamilaNeural'/);assert.match(tts.init.body,/seiscientos soles &amp; &lt;nada&gt; más/);
  // sin clave o con región rara no hay voz del servidor
  process.env.AZURE_SPEECH_REGION='east us; drop';assert.equal(azureTranscriber(),undefined);assert.equal(azureSynthesizer(),undefined);
 } finally {
  globalThis.fetch=realFetch;
  for(const [k,v] of [['AZURE_SPEECH_KEY',saved.k],['AZURE_SPEECH_REGION',saved.r],['AZURE_SPEECH_VOICE',saved.v]] as const){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
});
