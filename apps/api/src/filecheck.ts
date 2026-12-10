// Revisión básica de archivos dentro de la API, usada cuando no hay un procesador documental externo
// (DOCUMENT_PROCESSOR_URL). No es un antivirus: comprueba el tipo real por su firma, el tamaño y que el
// archivo no traiga contenido activo (JavaScript, acciones de apertura, archivos incrustados, macros).
import {inflateSync,inflateRawSync} from 'node:zlib';
import {requireThat} from './errors.js';

export const DOCX='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const reject=(code:string,message:string):never=>{requireThat(false,422,code,message);throw new Error('unreachable');};

export function sniff(data:Buffer,mime:string){
  const ok=mime==='application/pdf'?data.subarray(0,1024).includes('%PDF-')&&data.subarray(0,5).toString('latin1').replace(/^\s+/,'').startsWith('%PDF')
    :mime==='image/png'?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    :mime==='image/jpeg'?data[0]===0xff&&data[1]===0xd8&&data[2]===0xff
    :mime===DOCX?data.readUInt32LE(0)===0x04034b50:false;
  requireThat(ok,422,'MIME_MISMATCH','El contenido no corresponde al formato declarado.');
}

// Nombres PDF que ejecutan código, abren programas, envían datos o esconden archivos.
const ACTIVE=/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData|GoToE|Sound|Movie)(?![A-Za-z0-9])/;
const names=(s:string)=>s.replace(/#([0-9a-fA-F]{2})/g,(_,h)=>String.fromCharCode(parseInt(h,16)));

export function checkPdf(data:Buffer){
  const text=data.toString('latin1');
  requireThat(text.includes('%%EOF'),422,'PDF_INCOMPLETE','El PDF está incompleto o dañado.');
  const found=(s:string)=>{const m=ACTIVE.exec(names(s));if(m)reject('ACTIVE_CONTENT',`El PDF contiene contenido activo (${m[1]}). Guárdalo de nuevo con «Imprimir → Guardar como PDF» y vuelve a subirlo.`);};
  found(text.replace(/stream\r?\n[\s\S]*?endstream/g,'stream endstream'));
  const encrypted=/\/Encrypt(?![A-Za-z])/.test(names(text));let budget=200*1024*1024;
  // Las estructuras comprimidas (object streams) también pueden esconder acciones: se descomprimen y revisan.
  const re=/stream\r?\n/g;let m:RegExpExecArray|null;
  while((m=re.exec(text))){
    const dict=names(text.slice(Math.max(0,m.index-1024),m.index)),start=m.index+m[0].length,end=text.indexOf('endstream',start);if(end<0)break;re.lastIndex=end;
    const objStm=/\/Type\s*\/ObjStm/.test(dict);
    if(objStm&&encrypted)reject('PDF_PROTECTED','El PDF está protegido y no se puede revisar. Quita la protección (Imprimir → Guardar como PDF) y vuelve a subirlo.');
    if(objStm&&!/\/Filter/.test(dict)){found(data.subarray(start,end).toString('latin1'));continue;}
    if(/\/Subtype\s*\/Image/.test(dict)||!/\/FlateDecode/.test(dict)||encrypted)continue;
    let out:Buffer;try{out=inflateSync(data.subarray(start,end),{maxOutputLength:Math.min(budget,50*1024*1024)});}catch{if(objStm)reject('PDF_UNREADABLE','No se pudo revisar la estructura interna del PDF. Guárdalo de nuevo como PDF y vuelve a subirlo.');continue;}
    budget-=out.length;if(budget<=0)reject('PDF_TOO_COMPLEX','El PDF es demasiado complejo para revisarlo. Divídelo o redúcelo.');
    if(objStm)found(out.toString('latin1'));
  }
}

interface ZipEntry {name:string;method:number;flags:number;compressed:number;size:number;offset:number}
function zipEntries(data:Buffer){
  let eocd=-1;for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--)if(data.readUInt32LE(i)===0x06054b50){eocd=i;break;}
  requireThat(eocd>=0,422,'DOCX_INVALID','El documento Word está dañado.');
  const count=data.readUInt16LE(eocd+10),dirOffset=data.readUInt32LE(eocd+16);requireThat(count>0&&count<5000&&dirOffset<data.length&&count!==0xffff,422,'DOCX_INVALID','El documento Word no es válido.');
  const entries:ZipEntry[]=[];let p=dirOffset;
  for(let i=0;i<count;i++){
    requireThat(p+46<=data.length&&data.readUInt32LE(p)===0x02014b50,422,'DOCX_INVALID','El documento Word no es válido.');
    const nameLen=data.readUInt16LE(p+28),extra=data.readUInt16LE(p+30),comment=data.readUInt16LE(p+32);
    entries.push({flags:data.readUInt16LE(p+8),method:data.readUInt16LE(p+10),compressed:data.readUInt32LE(p+20),size:data.readUInt32LE(p+24),offset:data.readUInt32LE(p+42),name:data.subarray(p+46,p+46+nameLen).toString('utf8')});
    p+=46+nameLen+extra+comment;
  }
  return entries;
}
function zipRead(data:Buffer,e:ZipEntry){
  const p=e.offset;requireThat(p+30<=data.length&&data.readUInt32LE(p)===0x04034b50,422,'DOCX_INVALID','El documento Word no es válido.');
  const start=p+30+data.readUInt16LE(p+26)+data.readUInt16LE(p+28),raw=data.subarray(start,start+e.compressed);
  if(e.method===0)return raw;requireThat(e.method===8,422,'DOCX_INVALID','El documento Word usa una compresión no admitida.');
  return inflateRawSync(raw,{maxOutputLength:5*1024*1024});
}
export function checkDocx(data:Buffer){
  const entries=zipEntries(data);
  requireThat(entries.every(e=>!(e.flags&1)),422,'DOCX_PROTECTED','El documento Word está cifrado. Quita la contraseña y vuelve a subirlo.');
  requireThat(entries.reduce((s,e)=>s+e.size,0)<=300*1024*1024,422,'DOCX_TOO_LARGE','El documento Word descomprimido es demasiado grande.');
  const bad=entries.find(e=>/vbaProject|vbaData|activeX|\/embeddings\/|oleObject|\.(exe|dll|js|vbs|bat|cmd|ps1|hta|scr)$/i.test(e.name));
  if(bad)reject('ACTIVE_CONTENT','El documento Word contiene macros, controles u objetos incrustados. Guárdalo como «Documento de Word (.docx)» sin objetos o conviértelo a PDF.');
  const types=entries.find(e=>e.name==='[Content_Types].xml');requireThat(types,422,'DOCX_INVALID','El documento Word no es válido.');
  const ct=zipRead(data,types!).toString('utf8');
  requireThat(ct.includes('wordprocessingml.document.main+xml')&&!/macroEnabled/i.test(ct),422,'ACTIVE_CONTENT','El archivo no es un documento Word sin macros (.docx).');
  for(const e of entries.filter(e=>e.name.endsWith('.rels'))){
    const rels=zipRead(data,e).toString('utf8');
    for(const r of rels.match(/<Relationship\b[^>]*>/g)||[])if(/TargetMode\s*=\s*"External"/i.test(r)&&/\/(attachedTemplate|oleObject|frame|subDocument|package)"/i.test(r))
      reject('ACTIVE_CONTENT','El documento Word carga contenido externo (plantilla u objeto remoto). Guárdalo de nuevo como PDF y vuelve a subirlo.');
  }
}

/** Revisa el archivo y devuelve el tipo de vista previa: el propio archivo (PDF e imágenes) o ninguna (Word). */
export function inspectFile(data:Buffer,mime:string){
  sniff(data,mime);
  if(mime==='application/pdf')checkPdf(data);
  if(mime===DOCX)checkDocx(data);
  if(mime==='image/png')requireThat(data.includes(Buffer.from('IEND')),422,'IMAGE_INCOMPLETE','La imagen está incompleta.');
  return {preview:mime!==DOCX};
}
