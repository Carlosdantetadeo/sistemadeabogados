import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync,deflateRawSync} from 'node:zlib';
import {setup,api,seedCase} from './support.js';
import {DOCX} from '../src/filecheck.js';

const pdf=(body:string)=>Buffer.from(`%PDF-1.7\n${body}\ntrailer\n<<>>\n%%EOF\n`,'latin1');
function zip(files:Record<string,string>){
  const locals:Buffer[]=[],central:Buffer[]=[];let offset=0;
  for(const [name,content] of Object.entries(files)){
    const raw=Buffer.from(content),data=deflateRawSync(raw),n=Buffer.from(name);
    const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt32LE(data.length,18);h.writeUInt32LE(raw.length,22);h.writeUInt16LE(n.length,26);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(data.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
    locals.push(h,n,data);central.push(c,n);offset+=30+n.length+data.length;
  }
  const dir=Buffer.concat(central),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(files).length,8);e.writeUInt16LE(Object.keys(files).length,10);e.writeUInt32LE(dir.length,12);e.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,dir,e]);
}
const types='<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const cleanDocx=()=>zip({'[Content_Types].xml':types,'_rels/.rels':'<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>','word/document.xml':'<w:document><w:body><w:p>Hola</w:p></w:body></w:document>'});

test('revisión básica en la API: PDF, imagen y Word limpios se incorporan; contenido activo o tipo falso se rechaza',async()=>{
 const x=await setup();delete process.env.DOCUMENT_PROCESSOR_URL;
 try{
  const {caseId}=await seedCase(x);let n=0;
  const send=async(title:string,mime:string,file:Buffer,expect:number)=>{
    const up=await api(x,'post',`/cases/${caseId}/uploads`,'lawyer').send({title,filename:title,mime,sizeBytes:file.length,classification:'operational',economicDeclaration:false}).expect(202);
    await x.storage.put(up.body.upload.fields.key,file,mime);
    const done=await api(x,'post',`/uploads/${up.body.id}/complete`,'lawyer',`inline-check-${String(++n).padStart(6,'0')}`).send({version:1}).expect(expect);return {id:up.body.id,done:done.body};
  };
  // PDF limpio: vista previa = el mismo archivo validado; se confirma y aparece en la biblioteca con sus datos.
  const clean=pdf('1 0 obj\n<< /Type /Catalog /URI (https://ejemplo.pe) >>\nendobj\n2 0 obj\n<< /Length 20 >>\nstream\n/JS esto es texto de página\nendstream\nendobj');
  const ok=await send('Demanda.pdf','application/pdf',clean,200);assert.equal(ok.done.status,'preview_ready');assert.equal(ok.done.previewAvailable,true);
  const prev=await api(x,'get',`/uploads/${ok.id}/preview`,'lawyer').expect(200);assert.equal(prev.headers['content-type'].split(';')[0],'application/pdf');
  const doc=await api(x,'post',`/uploads/${ok.id}/confirm`,'lawyer','confirm-inline-00001').send({uploadId:ok.id,sha256:ok.done.sha256,confirmedFileAndDestination:true,version:ok.done.version}).expect(200);
  const list=await api(x,'get',`/cases/${caseId}/documents`,'lawyer').expect(200);const item=list.body.items.find((d:any)=>d.id===doc.body.id);
  assert.equal(item.mime,'application/pdf');assert.equal(item.sizeBytes,clean.length);assert.equal(item.sequence,1);assert.equal(item.reviewStatus,'reviewed');
  const dl=await api(x,'get',`/versions/${doc.body.currentVersionId}/download`,'lawyer').expect(200);assert.ok(Buffer.from(dl.body).equals(clean)||dl.text===clean.toString('latin1'));
  // Actuación vinculada al documento: solo documentos del mismo expediente.
  const act=await api(x,'post',`/cases/${caseId}/activities`,'lawyer').send({type:'escrito',title:'Demanda presentada',description:'Con anexo',occurredAt:new Date().toISOString(),documentIds:[doc.body.id]}).expect(201);
  assert.deepEqual(act.body.documentIds,[doc.body.id]);
  await api(x,'post',`/cases/${caseId}/activities`,'lawyer').send({type:'escrito',title:'Otro',description:'Documento ajeno',occurredAt:new Date().toISOString(),documentIds:['00000000-0000-4000-8000-000000000000']}).expect(422);
  // Notificación con documento de respaldo.
  await api(x,'post',`/cases/${caseId}/notices`,'lawyer').send({source:'SINOE',receivedAt:new Date().toISOString(),title:'Resolución 1',supportVersionId:doc.body.currentVersionId}).expect(201);
  // PDF con JavaScript visible, escondido con #xx o dentro de un object stream comprimido.
  for(const [body,code] of [['<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>','ACTIVE_CONTENT'],['<< /S /J#61vaScript >>','ACTIVE_CONTENT'],['<< /Names << /EmbeddedFiles 3 0 R >> >>','ACTIVE_CONTENT']] as const){
    const r=await send('Malo.pdf','application/pdf',pdf(body),422);assert.equal(r.done.code,code);
  }
  const hidden=deflateSync(Buffer.from('3 0 << /S /Launch /F (cmd.exe) >>'));
  const objstm=Buffer.concat([Buffer.from(`%PDF-1.7\n4 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${hidden.length} >>\nstream\n`,'latin1'),hidden,Buffer.from('\nendstream\nendobj\n%%EOF\n','latin1')]);
  assert.equal((await send('Oculto.pdf','application/pdf',objstm,422)).done.code,'ACTIVE_CONTENT');
  assert.equal((await send('Falso.pdf','application/pdf',Buffer.from('MZ ejecutable'),422)).done.code,'MIME_MISMATCH');
  // Imagen: vista previa con su propio tipo.
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('....IHDR....IEND')]);
  const img=await send('Foto.png','image/png',png,200);const ip=await api(x,'get',`/uploads/${img.id}/preview`,'lawyer').expect(200);assert.equal(ip.headers['content-type'].split(';')[0],'image/png');
  // Word: limpio se incorpora sin vista previa; con macros, objetos o plantilla remota se rechaza.
  const word=await send('Contrato.docx',DOCX,cleanDocx(),200);assert.equal(word.done.previewAvailable,false);
  await api(x,'get',`/uploads/${word.id}/preview`,'lawyer').expect(409);
  await api(x,'post',`/uploads/${word.id}/confirm`,'lawyer','confirm-inline-00002').send({uploadId:word.id,sha256:word.done.sha256,confirmedFileAndDestination:true,version:word.done.version}).expect(200);
  assert.equal((await send('Macro.docx',DOCX,zip({'[Content_Types].xml':types,'word/vbaProject.bin':'x'}),422)).done.code,'ACTIVE_CONTENT');
  assert.equal((await send('Remoto.docx',DOCX,zip({'[Content_Types].xml':types,'word/_rels/settings.xml.rels':'<Relationships><Relationship Id="r9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="http://malo.example/t.dotm" TargetMode="External"/></Relationships>'}),422)).done.code,'ACTIVE_CONTENT');
 }finally{await x.close();}
});
