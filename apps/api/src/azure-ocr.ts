import {ApiError,requireThat,unavailable} from './errors.js';

/**
 * Motor OCR: Azure AI Document Intelligence, modelo «prebuilt-read» (D09 aprobada por el usuario el 2026-12-16).
 * Flujo asíncrono sin trabajador: la API envía el documento (enlace temporal de solo lectura o, sin él, el archivo)
 * y guarda la «operación»; cada consulta del estado avanza el trabajo. El texto queda por página y por revisar.
 */
export const AZURE_ENGINE='azure-document-intelligence';
export const AZURE_API='2024-11-30';
export const AZURE_ENGINE_VERSION=`prebuilt-read ${AZURE_API}`;
export const MAX_OCR_PAGES=2000;          // máximo de páginas por documento del modelo Read
export const MAX_PAGE_TEXT=50000;         // mismo tope que el texto de una página revisada

export type OcrPage={page:number;text:string;confidence?:number};
export type OcrPoll={status:'running'}|{status:'failed';code:string}|{status:'succeeded';pages:OcrPage[]};

export function azureConfigured(){return !!(process.env.AZURE_DI_ENDPOINT?.trim()&&process.env.AZURE_DI_KEY?.trim());}

function config(){
  const endpoint=process.env.AZURE_DI_ENDPOINT?.trim().replace(/\/+$/,''),key=process.env.AZURE_DI_KEY?.trim();
  if(!endpoint||!key)throw unavailable('Motor OCR');
  let url:URL;try{url=new URL(endpoint);}catch{throw new ApiError(503,'INVALID_PROCESSOR','La dirección del motor OCR no es válida.');}
  requireThat(url.protocol==='https:'||process.env.NODE_ENV==='test',503,'INVALID_PROCESSOR','El motor OCR requiere HTTPS.');
  return {endpoint,origin:url.origin,key};
}

const engineError=(status:number)=>status===401||status===403
  ?new ApiError(503,'OCR_ENGINE_AUTH','La clave del motor OCR no es válida. Avisa a quien administra el sistema.')
  :status===429?new ApiError(503,'OCR_ENGINE_BUSY','El motor OCR está ocupado. Intenta de nuevo en un minuto.')
  :new ApiError(503,'OCR_ENGINE_UNAVAILABLE','El motor OCR no respondió. Intenta de nuevo en unos minutos.');

/** Envía el documento a Azure y devuelve la dirección de la operación para consultarla después. */
export async function azureSubmit(source:{url?:string;bytes?:Buffer}):Promise<string>{
  const {endpoint,origin,key}=config();
  const body=source.url?{urlSource:source.url}:{base64Source:source.bytes!.toString('base64')};
  let r:Response;
  try{r=await fetch(`${endpoint}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${AZURE_API}`,{method:'POST',signal:AbortSignal.timeout(60000),headers:{'Ocp-Apim-Subscription-Key':key,'Content-Type':'application/json'},body:JSON.stringify(body)});}
  catch{throw engineError(503);}
  if(r.status===400){const detail=await r.json().catch(()=>({}));const code=String(detail?.error?.innererror?.code||detail?.error?.code||'');
    throw new ApiError(422,'OCR_DOCUMENT_REJECTED',/Unsupported|Corrupt|Invalid(Content|File)/i.test(code)?'El motor OCR no pudo abrir el archivo. Guárdalo de nuevo como PDF y vuelve a intentarlo.':/TooLarge|PageCount|Size/i.test(code)?'El documento es demasiado grande para el motor OCR. Divídelo en partes.':'El motor OCR rechazó el documento.');}
  if(r.status!==202)throw engineError(r.status);
  const operation=r.headers.get('operation-location')||'';
  requireThat(operation&&safeOrigin(operation)===origin,503,'OCR_ENGINE_UNAVAILABLE','El motor OCR no devolvió una operación válida.');
  return operation;
}

const safeOrigin=(u:string)=>{try{return new URL(u).origin;}catch{return '';}};

/** Consulta una operación: sigue en curso, falló o devuelve el texto por página. */
export async function azurePoll(operation:string):Promise<OcrPoll>{
  const {origin,key}=config();
  requireThat(safeOrigin(operation)===origin,409,'OCR_OPERATION_INVALID','La lectura pertenece a otro motor OCR.');
  let r:Response;
  try{r=await fetch(operation,{signal:AbortSignal.timeout(20000),headers:{'Ocp-Apim-Subscription-Key':key}});}
  catch{return {status:'running'};}                       // fallo de red pasajero: se reintenta en la próxima consulta
  if(r.status===404)return {status:'failed',code:'OCR_OPERATION_EXPIRED'};
  if(r.status===401||r.status===403)throw engineError(r.status);
  if(!r.ok)return {status:'running'};
  const j:any=await r.json().catch(()=>null);
  if(!j||j.status==='running'||j.status==='notStarted')return {status:'running'};
  if(j.status!=='succeeded')return {status:'failed',code:'OCR_ENGINE_FAILED'};
  return {status:'succeeded',pages:azurePages(j.analyzeResult)};
}

/** Texto por página en el orden de lectura del modelo, con la confianza media de sus palabras. */
export function azurePages(result:any):OcrPage[]{
  const pages:any[]=Array.isArray(result?.pages)?result.pages:[];
  requireThat(pages.length>0,422,'OCR_RESULT_EMPTY','El motor OCR no encontró páginas en el documento.');
  requireThat(pages.length<=MAX_OCR_PAGES,422,'OCR_TOO_MANY_PAGES',`El documento supera ${MAX_OCR_PAGES} páginas. Divídelo en partes.`);
  const content=typeof result.content==='string'?result.content:'';
  const seen=new Set<number>();
  return pages.map((p,i)=>{
    const page=Number.isSafeInteger(p?.pageNumber)&&p.pageNumber>0?p.pageNumber:i+1;
    requireThat(!seen.has(page),422,'OCR_RESULT_INVALID','Resultado OCR no válido.');seen.add(page);
    let text=Array.isArray(p?.lines)?p.lines.map((l:any)=>typeof l?.content==='string'?l.content:'').join('\n')
      :Array.isArray(p?.spans)?p.spans.map((s:any)=>content.slice(s.offset,s.offset+s.length)).join(''):'';
    text=text.slice(0,MAX_PAGE_TEXT);
    const words:any[]=Array.isArray(p?.words)?p.words.filter((w:any)=>typeof w?.confidence==='number'):[];
    const confidence=words.length?Math.round(words.reduce((s,w)=>s+Math.min(1,Math.max(0,w.confidence)),0)/words.length*1000)/1000:undefined;
    return {page,text,confidence};
  }).sort((a,b)=>a.page-b.page);
}
