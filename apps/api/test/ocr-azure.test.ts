import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api,seedCase,seedDocument} from './support.js';
import {azurePages} from '../src/azure-ocr.js';

const ENDPOINT='https://azure.example.test',OP=ENDPOINT+'/documentintelligence/documentModels/prebuilt-read/analyzeResults/';
const page=(n:number,lines:string[],conf=.98)=>({pageNumber:n,lines:lines.map(content=>({content})),words:lines.join(' ').split(' ').map(content=>({content,confidence:conf}))});

/** Azure falso: cuenta los envíos y responde «en curso» la primera consulta de cada operación. */
function fakeAzure(results:Record<string,any>){
 const calls={submits:[] as any[],polls:0};let n=0;const seen=new Set<string>();
 const original=globalThis.fetch;
 globalThis.fetch=(async(input:any,init:any={})=>{
  const url=String(input);
  assert.equal(init.headers?.['Ocp-Apim-Subscription-Key'],'clave-prueba');
  if(init.method==='POST'){assert.match(url,/prebuilt-read:analyze\?api-version=2024-11-30$/);calls.submits.push(JSON.parse(init.body));const id='op'+(++n);return new Response(null,{status:202,headers:{'Operation-Location':OP+id}});}
  calls.polls++;const id=url.slice(OP.length);
  if(!seen.has(id)){seen.add(id);return Response.json({status:'running'});}
  return Response.json(results[id]??{status:'failed',error:{code:'InternalServerError'}});
 }) as typeof fetch;
 return {calls,restore(){globalThis.fetch=original;}};
}

test('OCR con Azure: una lectura por versión, avanza al consultar, texto por página para revisar y sin trabajador',async()=>{
 const x=await setup();process.env.AZURE_DI_ENDPOINT=ENDPOINT+'/';process.env.AZURE_DI_KEY='clave-prueba';delete process.env.OCR_PROCESSOR_URL;
 const azure=fakeAzure({op1:{status:'succeeded',analyzeResult:{pages:[page(1,['EXPEDIENTE : 00123-2024-0-1801-JR-CI-01','JUEZ : PEREZ GOMEZ, ANA']),page(2,['Segunda hoja'],.5)]}}});
 try{
  const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);
  const created=(await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'lawyer','azure-ocr-create-0001').send({language:'es',confirmedSourceVersion:true}).expect(202)).body;
  assert.equal(created.status,'processing');assert.equal(created.engine,'azure-document-intelligence');
  // sin enlace temporal (almacenamiento de prueba) se envía el archivo; nunca dos veces la misma versión
  assert.equal(Buffer.from(azure.calls.submits[0].base64Source,'base64').toString(),doc.body.toString());
  const again=(await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'assistant','azure-ocr-create-0002').send({language:'es',confirmedSourceVersion:true}).expect(202)).body;
  assert.equal(again.id,created.id);assert.equal(azure.calls.submits.length,1,'no se cobra otra lectura');
  // la lista de documentos muestra el estado de la lectura
  const docs=(await api(x,'get',`/cases/${caseId}/documents`,'lawyer').expect(200)).body.items;
  assert.equal(docs[0].ocrJobId,created.id);assert.equal(docs[0].ocrStatus,'processing');
  // el trabajador no toma la operación externa
  assert.deepEqual(await x.runtime.worker.runOnce(),{processed:0});
  // primera consulta: en curso; segunda: texto por página
  assert.equal((await api(x,'get',`/ocr-jobs/${created.id}`,'lawyer').expect(200)).body.status,'processing');
  const done=(await api(x,'get',`/ocr-jobs/${created.id}`,'lawyer').expect(200)).body;
  assert.equal(done.status,'needs_review');assert.equal(done.pages.length,2);
  assert.equal(done.pages[0].rawText,'EXPEDIENTE : 00123-2024-0-1801-JR-CI-01\nJUEZ : PEREZ GOMEZ, ANA');assert.equal(done.pages[1].confidence,.5);
  const polls=azure.calls.polls;await api(x,'get',`/ocr-jobs/${created.id}`,'lawyer').expect(200);assert.equal(azure.calls.polls,polls,'terminado no vuelve a consultar Azure');
  // el texto leído sirve para la ficha judicial con el mismo lector del CEJ
  const draft=(await api(x,'post',`/cases/${caseId}/judicial/extract`,'lawyer','azure-ocr-judicial-01').send({source:'ocr',ocrJobId:created.id}).expect(200)).body;
  assert.equal(draft.fields.numero,'00123-2024-0-1801-JR-CI-01');assert.equal(draft.fields.juez,'PEREZ GOMEZ, ANA');
  // revisión por página
  const reviewed=(await api(x,'post',`/ocr-jobs/${created.id}/review`,'lawyer','azure-ocr-review-0001').send({sourceVersionId:doc.ver,revision:done.revision,pages:[{page:1,text:'Texto corregido'},{page:2,text:'Segunda hoja'}],reason:'Comparado con el original',confirmedAgainstOriginal:true}).expect(200)).body;
  assert.equal(reviewed.status,'reviewed');
  // clientes sin OCR interno; auditoría del envío y del resultado
  await api(x,'get',`/ocr-jobs/${created.id}`,'client').expect(403);
  const actions=(await x.db.query('SELECT action FROM audit_events WHERE resource_id=$1 ORDER BY occurred_at',[created.id])).rows.map((r:any)=>r.action);
  assert.ok(actions.includes('createOCRJob')&&actions.includes('completeOCRJob'));
 } finally {azure.restore();delete process.env.AZURE_DI_ENDPOINT;delete process.env.AZURE_DI_KEY;await x.close();}
});

test('OCR con Azure: si la lectura falla queda marcada y se puede volver a pedir',async()=>{
 const x=await setup();process.env.AZURE_DI_ENDPOINT=ENDPOINT;process.env.AZURE_DI_KEY='clave-prueba';
 const azure=fakeAzure({op2:{status:'succeeded',analyzeResult:{pages:[page(1,['Hoja legible'])]}}});
 try{
  const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);
  const first=(await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'lawyer','azure-ocr-fail-00001').send({language:'es',confirmedSourceVersion:true}).expect(202)).body;
  await api(x,'get',`/ocr-jobs/${first.id}`,'lawyer').expect(200);
  const failed=(await api(x,'get',`/ocr-jobs/${first.id}`,'lawyer').expect(200)).body;
  assert.equal(failed.status,'failed');assert.equal(failed.errorCode,'OCR_ENGINE_FAILED');
  const retry=(await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'lawyer','azure-ocr-fail-00002').send({language:'es',confirmedSourceVersion:true}).expect(202)).body;
  assert.notEqual(retry.id,first.id);assert.equal(azure.calls.submits.length,2);
  await api(x,'get',`/ocr-jobs/${retry.id}`,'lawyer').expect(200);
  assert.equal((await api(x,'get',`/ocr-jobs/${retry.id}`,'lawyer').expect(200)).body.status,'needs_review');
 } finally {azure.restore();delete process.env.AZURE_DI_ENDPOINT;delete process.env.AZURE_DI_KEY;await x.close();}
});

test('OCR con Azure: clave inválida o motor sin configurar no envían el documento',async()=>{
 const x=await setup();
 try{
  const {caseId}=await seedCase(x),doc=await seedDocument(x,caseId);delete process.env.OCR_PROCESSOR_URL;
  await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'lawyer','azure-ocr-noconf-001').send({language:'es',confirmedSourceVersion:true}).expect(503);
  process.env.AZURE_DI_ENDPOINT=ENDPOINT;process.env.AZURE_DI_KEY='clave-prueba';
  const original=globalThis.fetch;globalThis.fetch=(async()=>new Response('{}',{status:401})) as typeof fetch;
  try{const r=await api(x,'post',`/versions/${doc.ver}/ocr-jobs`,'lawyer','azure-ocr-badkey-001').send({language:'es',confirmedSourceVersion:true}).expect(503);assert.equal(r.body.code,'OCR_ENGINE_AUTH');}
  finally{globalThis.fetch=original;}
  assert.equal((await x.db.query('SELECT count(*)::int n FROM ocr_jobs')).rows[0].n,0,'no quedan lecturas a medias');
  // páginas: líneas en orden, confianza media y tope de páginas
  assert.deepEqual(azurePages({pages:[page(2,['b']),page(1,['a','c'],.8)]}).map(p=>[p.page,p.text,p.confidence]),[[1,'a\nc',.8],[2,'b',.98]]);
  assert.throws(()=>azurePages({pages:[]}),/no encontró páginas/);
 } finally {delete process.env.AZURE_DI_ENDPOINT;delete process.env.AZURE_DI_KEY;await x.close();}
});
