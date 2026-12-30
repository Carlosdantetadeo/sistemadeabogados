// Cifras en palabras para la voz del agente («S/ 12,500.50» → «doce mil quinientos soles con cincuenta céntimos»).
// La pantalla muestra las cifras tal cual; solo el texto hablado se convierte.
const UNITS=['cero','uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce','trece','catorce','quince','dieciséis','diecisiete','dieciocho','diecinueve','veinte','veintiuno','veintidós','veintitrés','veinticuatro','veinticinco','veintiséis','veintisiete','veintiocho','veintinueve'];
const TENS=['','','','treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'];
const HUNDREDS=['','ciento','doscientos','trescientos','cuatrocientos','quinientos','seiscientos','setecientos','ochocientos','novecientos'];

function below1000(n:number):string{
 if(n===100)return 'cien';
 const h=Math.floor(n/100),r=n%100;
 const rest=r<30?(r?UNITS[r]!:''):TENS[Math.floor(r/10)]!+(r%10?' y '+UNITS[r%10]:'');
 return [HUNDREDS[h],rest].filter(Boolean).join(' ');
}
/** Entero no negativo en palabras («uno» se apocopa delante de sustantivos: «veintiún soles», «un millón»). */
export function integerWords(n:number,apocope=false):string{
 n=Math.floor(Math.abs(n));
 if(n===0)return 'cero';
 const parts:string[]=[];
 const millions=Math.floor(n/1e6),thousands=Math.floor((n%1e6)/1000),rest=n%1000;
 if(millions)parts.push(millions===1?'un millón':integerWords(millions,true)+' millones');
 if(thousands)parts.push(thousands===1?'mil':apocopar(below1000(thousands))+' mil');
 if(rest)parts.push(apocope?apocopar(below1000(rest)):below1000(rest));
 return parts.join(' ');
}
const apocopar=(s:string)=>s.replace(/veintiuno$/,'veintiún').replace(/(^|\s)uno$/,'$1un');

const CURRENCY:Record<string,[string,string]>={'S/':['sol','soles'],'US$':['dólar','dólares'],'€':['euro','euros']};
export function amountWords(symbol:string,value:string):string{
 const [singular,plural]=CURRENCY[symbol]||['','']; const clean=value.replace(/,/g,'');const negative=clean.startsWith('-');
 const [int='0',dec='00']=clean.replace('-','').split('.');const n=Number(int),c=Number(dec.padEnd(2,'0').slice(0,2));
 const words=`${negative?'menos ':''}${integerWords(n,true)} ${n===1?singular:plural}`.replace(/(millón|millones) (soles|dólares|euros)$/,'$1 de $2');
 return c?`${words} con ${integerWords(c)} céntimos`:words;
}
/** Texto para leer en voz alta: montos en palabras, sin símbolos que la voz lee mal. */
export function forSpeech(text:string):string{
 return text
  .replace(/(S\/|US\$|€)\s?(-?[\d,]+(?:\.\d{1,2})?)/g,(_,s:string,v:string)=>amountWords(s,v))
  .replace(/(\d+(?:[.,]\d+)?)\s?%/g,'$1 por ciento')
  .replace(/[*_#`]/g,'');
}
