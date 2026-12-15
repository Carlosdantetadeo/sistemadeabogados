import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setup,api,seedCase,seedDocument} from './support.js';
import {parseJudicialText,normalizeNumber,parseDate} from '../src/judicial-parser.js';

const fixture=(name:string)=>readFile(new URL('./fixtures/'+name,import.meta.url),'utf8');

test('lector judicial: el reporte del CEJ y la cédula leída por OCR dan las mismas casillas normalizadas',async()=>{
 const cej=parseJudicialText(await fixture('cej-reporte.txt')),ocr=parseJudicialText(await fixture('cedula-ocr.txt'));
 assert.equal(cej.fields.numero,'00123-2024-0-1801-JR-CI-01');assert.equal(ocr.fields.numero,cej.fields.numero);
 assert.equal(cej.fields.fechaInicio,'2024-03-15');assert.equal(cej.fields.etapa,'EJECUCION');assert.equal(cej.fields.observacion,undefined);
 // mismas casillas en mayúsculas y sin tildes, vengan de donde vengan
 assert.equal(ocr.fields.materia,cej.fields.materia);assert.equal(ocr.fields.especialista?.replace(',',''),cej.fields.especialista?.replace(',',''));
 assert.deepEqual(cej.parties,[{rol:'DEMANDANTE',nombre:'QUISPE MAMANI, JUAN CARLOS',tipoPersona:'NATURAL'},{rol:'DEMANDADO',nombre:'INVERSIONES ANDINAS S.A.C.',tipoPersona:'JURIDICA'}]);
 assert.deepEqual(ocr.parties.map(p=>p.nombre),['QUISPE MAMANI JUAN CARLOS','INVERSIONES ANDINAS S.A.C.']);
 // seguimiento: escrito y resolución, ordenados por fecha, sin la numeración ni los botones de la página
 assert.deepEqual(cej.actions.map(a=>[a.fecha,a.hora,a.acto,a.resolucion]),[['2024-06-03','11:34','ESCRITO',undefined],['2024-06-05',undefined,'DECRETO','CINCO']]);
 assert.equal(cej.actions[1]!.descripcion,'SE PROVEE ESCRITO DEL DEMANDANTE');assert.equal(cej.actions[0]!.descripcion,undefined);
 assert.deepEqual(cej.warnings,[]);
});

test('lector judicial: formatos de número y fechas',()=>{
 assert.equal(normalizeNumber('Exp. 4521-2023-12-0401-jr-fc-2'),'04521-2023-12-0401-JR-FC-02');
 assert.equal(normalizeNumber('sin número'),undefined);
 assert.deepEqual(parseDate('05/06/2024 03:15 PM'),{fecha:'2024-06-05',hora:'15:15'});
 assert.deepEqual(parseDate('Lima, 5 de setiembre de 2024'),{fecha:'2024-09-05',hora:undefined});
 assert.equal(parseDate('31/02/2024'),undefined);
 const label=parseJudicialText('Expediente N°:\n00045-2025-0-1801-JR-LA-03\nÓrgano Jurisdiccional:\n3° Juzgado de Trabajo\n');
 assert.equal(label.fields.numero,'00045-2025-0-1801-JR-LA-03');assert.equal(label.fields.organo,'3° JUZGADO DE TRABAJO');
});

test('importar ficha judicial: leer no guarda, importar actualiza la ficha y crea actuaciones sin duplicar (R03 R04)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x);
  const draft=(await api(x,'post',`/cases/${caseId}/judicial/extract`,'lawyer').send({source:'text',text:await fixture('cej-reporte.txt')}).expect(200)).body;
  assert.equal(draft.fields.numero,'00123-2024-0-1801-JR-CI-01');assert.equal(draft.actions.length,2);assert.ok(draft.actions.every((a:any)=>a.exists===false));
  assert.equal((await x.db.query('SELECT count(*)::int n FROM activities WHERE case_id=$1',[caseId])).rows[0].n,0);
  let c=(await api(x,'get','/cases/'+caseId,'lawyer').expect(200)).body;
  const body={source:'text',fields:{...draft.fields,juez:'  pérez garcía, ana maría '},parties:draft.parties,actions:draft.actions.map(({exists,key,...a}:any)=>a),reason:'Importar reporte del CEJ',version:c.version};
  const done=(await api(x,'post',`/cases/${caseId}/judicial/import`,'lawyer').send(body).expect(200)).body;
  assert.equal(done.createdActivities,2);assert.equal(done.skippedActivities,0);
  // el servidor vuelve a normalizar lo que el usuario corrigió
  assert.equal(done.case.judicial.fields.juez,'PEREZ GARCIA, ANA MARIA');assert.equal(done.case.judicialNumber,'00123-2024-0-1801-JR-CI-01');
  assert.equal(done.case.authority,'1° JUZGADO CIVIL - SEDE ALZAMORA VALDEZ');assert.equal(done.case.stage,'EJECUCION');
  const acts=(await api(x,'get',`/cases/${caseId}/activities`,'lawyer').expect(200)).body.items;
  const res=acts.find((a:any)=>a.type==='resolucion');assert.equal(res.title,'Resolución CINCO · DECRETO');assert.equal(res.occurredAt.slice(0,10),'2024-06-05');assert.match(res.description,/TÉNGASE PRESENTE/);
  assert.equal(acts.find((a:any)=>a.type==='escrito').title,'Escrito');
  // segunda lectura: ya existen; reimportar no duplica
  const again=(await api(x,'post',`/cases/${caseId}/judicial/extract`,'lawyer').send({source:'text',text:await fixture('cej-reporte.txt')}).expect(200)).body;
  assert.ok(again.actions.every((a:any)=>a.exists===true));
  const second=(await api(x,'post',`/cases/${caseId}/judicial/import`,'lawyer').send({...body,version:done.case.version}).expect(200)).body;
  assert.equal(second.createdActivities,0);assert.equal(second.skippedActivities,2);
  // versión vieja: conflicto
  await api(x,'post',`/cases/${caseId}/judicial/import`,'lawyer').send(body).expect(409);
  // otro proceso: número distinto se rechaza
  c=(await api(x,'get','/cases/'+caseId,'lawyer').expect(200)).body;
  const other=await api(x,'post',`/cases/${caseId}/judicial/import`,'lawyer').send({...body,fields:{numero:'00999-2024-0-1801-JR-CI-01'},version:c.version}).expect(409);
  assert.equal(other.body.code,'JUDICIAL_NUMBER_MISMATCH');
  // texto sin datos judiciales
  const none=await api(x,'post',`/cases/${caseId}/judicial/extract`,'lawyer').send({source:'text',text:'Hola, esto no es un expediente judicial de ninguna clase.'}).expect(422);
  assert.equal(none.body.code,'NOT_RECOGNIZED');
  // auditoría
  assert.ok((await x.db.query("SELECT 1 FROM audit_events WHERE case_id=$1 AND action='importJudicial'",[caseId])).rows.length>=1);
  // cliente y personas sin acceso no leen ni importan
  await api(x,'post',`/cases/${caseId}/judicial/extract`,'client').send({source:'text',text:await fixture('cej-reporte.txt')}).expect(403);
 } finally {await x.close();}
});

test('importar ficha judicial desde el texto OCR revisado de un documento del expediente (R05)',async()=>{
 const x=await setup();try{
  const {caseId}=await seedCase(x),{ver}=await seedDocument(x,caseId);
  const job=randomUUID();
  await x.db.query("INSERT INTO ocr_jobs(id,firm_id,source_version_id,requested_by,status) VALUES($1,$2,$3,$4,'needs_review')",[job,x.firm,ver,x.users.lawyer.id]);
  await x.db.query('INSERT INTO ocr_pages(id,firm_id,job_id,page,raw_text,reviewed_text) VALUES($1,$2,$3,1,$4,$5)',[randomUUID(),x.firm,job,'EXPEDIENTE : 123-2024-O-1801','' + await fixture('cedula-ocr.txt')]);
  const draft=(await api(x,'post',`/cases/${caseId}/judicial/extract`,'lawyer').send({source:'ocr',ocrJobId:job}).expect(200)).body;
  assert.equal(draft.fields.numero,'00123-2024-0-1801-JR-CI-01');assert.equal(draft.fields.organo,'1° JUZGADO CIVIL DE LIMA');assert.equal(draft.parties.length,2);
  // un OCR de otro expediente no sirve aquí
  const {caseId:otherCase}=await seedCase(x);
  await api(x,'post',`/cases/${otherCase}/judicial/extract`,'lawyer').send({source:'ocr',ocrJobId:job}).expect(404);
 } finally {await x.close();}
});
