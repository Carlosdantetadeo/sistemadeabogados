// Voz del agente con Azure Speech (D10, opción 2 aprobada por el usuario el 2026-12-29): el mismo proveedor del OCR (D09),
// así que no se suma un tercero. Voz a texto con «fast transcription» y texto a voz con voces peruanas.
// Las claves solo existen en el servidor (AZURE_SPEECH_KEY, AZURE_SPEECH_REGION); el audio no se guarda.
import {ApiError} from './errors.js';
import type {Row} from './db.js';

const env=(k:string)=>process.env[k]?.trim()||undefined;
const STT_API='2025-10-15';
export const DEFAULT_VOICE='es-PE-CamilaNeural';
/** Formatos que la app envía y que «fast transcription» acepta (WAV μ-law de la app; WebM/OGG Opus de respaldo). */
export const AUDIO_TYPES=/^audio\/(wav|x-wav|wave|webm|ogg)(;.*)?$/i;

export type Transcriber=(audio:Buffer,mime:string,phrases:string[])=>Promise<string>;
export type Synthesizer=(text:string)=>Promise<Buffer>;

function config(){
 const key=env('AZURE_SPEECH_KEY'),region=env('AZURE_SPEECH_REGION')?.toLowerCase();
 if(!key||!region||!/^[a-z0-9]+$/.test(region))return undefined;
 return {key,region,voice:env('AZURE_SPEECH_VOICE')||DEFAULT_VOICE};
}
export const speechConfigured=()=>!!config();

/** Voz a texto: «fast transcription» de Azure en español de Perú, con los nombres del equipo como frases conocidas. */
export function azureTranscriber():Transcriber|undefined{
 const c=config();if(!c)return undefined;
 return async(audio,mime,phrases)=>{
  const form=new FormData();
  const ext=/webm/i.test(mime)?'webm':/ogg/i.test(mime)?'ogg':'wav';
  form.append('audio',new Blob([new Uint8Array(audio)],{type:mime.split(';')[0]}),'pregunta.'+ext);
  form.append('definition',JSON.stringify({locales:['es-PE'],profanityFilterMode:'None',...(phrases.length?{phraseList:{phrases:phrases.slice(0,100)}}:{})}));
  const r=await fetch(`https://${c.region}.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=${STT_API}`,{method:'POST',headers:{'Ocp-Apim-Subscription-Key':c.key},body:form,signal:AbortSignal.timeout(20_000)});
  if(!r.ok){console.error(JSON.stringify({code:'AZURE_STT_FAILED',status:r.status}));throw new ApiError(502,'STT_FAILED','No pude entender el audio. Inténtalo de nuevo o escribe la pregunta.');}
  const j=await r.json() as Row;
  return String(j.combinedPhrases?.[0]?.text??(j.phrases||[]).map((p:Row)=>p.text).join(' ')).trim();
 };
}

const xml=(s:string)=>s.replace(/[<>&'"]/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&apos;','"':'&quot;'}[ch]!));
/** Texto a voz: MP3 con la voz peruana configurada. */
export function azureSynthesizer():Synthesizer|undefined{
 const c=config();if(!c)return undefined;
 return async text=>{
  const lang=/^[a-z]{2}-[A-Z]{2}/.exec(c.voice)?.[0]||'es-PE';
  const ssml=`<speak version='1.0' xml:lang='${lang}'><voice xml:lang='${lang}' name='${xml(c.voice)}'>${xml(text.slice(0,2500))}</voice></speak>`;
  const r=await fetch(`https://${c.region}.tts.speech.microsoft.com/cognitiveservices/v1`,{method:'POST',
   headers:{'Ocp-Apim-Subscription-Key':c.key,'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'audio-24khz-48kbitrate-mono-mp3','User-Agent':'leixdei-agente'},body:ssml,signal:AbortSignal.timeout(15_000)});
  if(!r.ok){console.error(JSON.stringify({code:'AZURE_TTS_FAILED',status:r.status}));throw new Error('TTS '+r.status);}
  return Buffer.from(await r.arrayBuffer());
 };
}

// ---------- Nombres de clientes fuera del audio ----------
const fold=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
/** Palabras que no identifican a nadie y no se tapan solas («de», «SAC», «Empresa»…). */
const COMMON=new Set(['de','del','la','las','los','el','y','e','sac','sa','saa','srl','eirl','sociedad','anonima','cerrada','empresa','empresas','grupo','compania','corporacion','inversiones','servicios','peru','lima','abogados','asociados','cliente','clientes','señor','señora']);
/** Junta los nombres de clientes que aparecen en el resultado de una herramienta (campos «cliente»). */
export function collectClientNames(value:unknown,into:Set<string>,depth=0):Set<string>{
 if(depth>6||value==null)return into;
 if(Array.isArray(value)){for(const v of value)collectClientNames(v,into,depth+1);return into;}
 if(typeof value==='object')for(const [k,v] of Object.entries(value as Row)){
  if(k==='cliente'&&typeof v==='string'&&v.trim().length>=3)into.add(v.trim());
  else collectClientNames(v,into,depth+1);
 }
 return into;
}
/**
 * Reemplaza en el texto hablado los nombres de clientes (completos o por apellido/palabra distintiva) por «el cliente».
 * La pantalla sigue mostrando el texto completo. Comparación sin tildes ni mayúsculas.
 */
export function hideClientNames(text:string,names:Iterable<string>):string{
 const terms=new Set<string>();
 for(const n of names){
  const words=n.split(/[\s,.;]+/).filter(Boolean);
  terms.add(words.join(' '));
  for(const w of words)if(w.length>=4&&!COMMON.has(fold(w)))terms.add(w);
 }
 if(!terms.size)return text;
 // Del más largo al más corto: primero el nombre completo, luego cada palabra suelta. Se busca sobre el texto sin
 // tildes ni mayúsculas; tras NFC cada letra con tilde ocupa una posición, así que las posiciones coinciden.
 const sorted=[...terms].sort((a,b)=>b.length-a.length).map(fold);
 let out=text.normalize('NFC');
 for(const term of sorted){
  const pattern=term.split(' ').map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('[\\s,]+');
  const re=new RegExp(`(^|[^a-z0-9])(${pattern})(?=$|[^a-z0-9])`,'g');
  const folded=fold(out);let result='',last=0,m:RegExpExecArray|null;
  while((m=re.exec(folded))){const start=m.index+m[1]!.length,end=start+m[2]!.length;result+=out.slice(last,start)+'el cliente';last=end;}
  out=result+out.slice(last);
 }
 // Arreglos de gramática tras los reemplazos: «el cliente el cliente», «a el cliente», «el señor el cliente».
 return out
  .replace(/el cliente(?:[\s,]+el cliente)+/g,'el cliente')
  .replace(/(^|\s)(?:(?:el|la)\s+)?(?:señor|señora|sr\.|sra\.|don|doña)\s+el cliente/gi,'$1el cliente')
  .replace(/(^|\s)(?:el|la)\s+el cliente/gi,'$1el cliente')
  .replace(/(^|\s)a el cliente/gi,'$1al cliente')
  .replace(/(^|\s)de el cliente/gi,'$1del cliente')
  .replace(/(^|[.!?]\s+)el cliente/g,(_,p:string)=>p+'El cliente');
}
