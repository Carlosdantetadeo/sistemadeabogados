import {createHash} from 'node:crypto';

/**
 * Lector único de fichas judiciales (Perú). Recibe texto, ya sea pegado del reporte del CEJ o
 * sacado por OCR de una cédula o resolución, y devuelve SIEMPRE las mismas casillas normalizadas:
 * número con formato del Poder Judicial, fechas ISO, textos en mayúsculas y partes uniformes.
 * Es determinista: no usa IA ni servicios externos y no guarda nada; quien importa revisa antes.
 */
export const FIELD_KEYS = ['numero', 'organo', 'distrito', 'juez', 'especialista', 'fechaInicio', 'proceso', 'observacion', 'especialidad', 'materia', 'estado', 'etapa', 'fechaConclusion', 'ubicacion', 'motivoConclusion', 'sumilla'] as const;
export type FieldKey = typeof FIELD_KEYS[number];
export type JudicialFields = Partial<Record<FieldKey, string>>;
export type JudicialParty = {rol: string; tipoPersona?: 'NATURAL' | 'JURIDICA'; nombre: string};
export type JudicialAction = {key: string; fecha: string; hora?: string; resolucion?: string; tipoNotificacion?: string; acto?: string; fojas?: string; proveido?: string; sumilla?: string; descripcion?: string};
export type JudicialDraft = {fields: JudicialFields; parties: JudicialParty[]; actions: JudicialAction[]; recognized: number; warnings: string[]};

type ActionKey = 'fechaResolucion' | 'fechaIngreso' | 'resolucion' | 'tipoNotificacion' | 'acto' | 'fojas' | 'proveido' | 'sumilla' | 'descripcion';
type Label = {re: string; key: FieldKey | ActionKey | 'party'; scope: 'case' | 'action' | 'both'};

// Etiquetas sin tildes (el texto se compara plegado). El orden importa: primero las más largas.
const LABELS: Label[] = [
  {re: 'FECHA\\s+DE\\s+RESOLUCION', key: 'fechaResolucion', scope: 'action'},
  {re: 'FECHA\\s+DE\\s+INGRESO', key: 'fechaIngreso', scope: 'action'},
  {re: 'FECHA\\s+DE\\s+INICIO', key: 'fechaInicio', scope: 'case'},
  {re: 'FECHA\\s+(?:DE\\s+)?CONCLUSION', key: 'fechaConclusion', scope: 'case'},
  {re: 'MOTIVO\\s+(?:DE\\s+)?CONCLUSION', key: 'motivoConclusion', scope: 'case'},
  {re: 'TIPO\\s+DE\\s+NOTIFICACION', key: 'tipoNotificacion', scope: 'action'},
  {re: 'DESCRIPCION(?:\\s+DE(?:L)?\\s+USUARIO)?', key: 'descripcion', scope: 'action'},
  {re: 'ORGANO\\s+JURISDICCIONAL', key: 'organo', scope: 'case'},
  {re: 'DISTRITO\\s+JUDICIAL', key: 'distrito', scope: 'case'},
  {re: 'ESPECIALISTA(?:\\s+LEGAL)?', key: 'especialista', scope: 'case'},
  {re: 'SECRETARI[OA](?:\\s+JUDICIAL)?', key: 'especialista', scope: 'case'},
  {re: 'ETAPA\\s+PROCESAL', key: 'etapa', scope: 'case'},
  {re: 'VIA\\s+PROCEDIMENTAL', key: 'proceso', scope: 'case'},
  {re: '(?:N[°º]\\s*(?:DE\\s+)?)EXPEDIENTE', key: 'numero', scope: 'case'},
  {re: 'EXPEDIENTE(?:\\s*(?:N[°º.]*|NRO\\.?|NUMERO))?', key: 'numero', scope: 'case'},
  {re: 'EXP\\.(?:\\s*N[°º.]*)?', key: 'numero', scope: 'case'},
  {re: 'MATERIA(?:\\s*\\(S\\)|S)?', key: 'materia', scope: 'case'},
  {re: 'ESPECIALIDAD', key: 'especialidad', scope: 'case'},
  {re: 'OBSERVACION(?:ES)?', key: 'observacion', scope: 'case'},
  {re: 'UBICACION', key: 'ubicacion', scope: 'case'},
  {re: 'JUZGADO', key: 'organo', scope: 'case'},
  {re: 'JUEZA?', key: 'juez', scope: 'case'},
  {re: 'PROCESO', key: 'proceso', scope: 'case'},
  {re: 'ESTADO', key: 'estado', scope: 'case'},
  {re: 'RESOLUCION(?:\\s*N[°º.]*)?', key: 'resolucion', scope: 'action'},
  {re: 'PROVEIDO', key: 'proveido', scope: 'action'},
  {re: 'FOJAS?', key: 'fojas', scope: 'action'},
  {re: 'ACTO', key: 'acto', scope: 'action'},
  {re: 'SUMILLA', key: 'sumilla', scope: 'both'},
];
const ROLES = ['TERCERO CIVILMENTE RESPONSABLE', 'MINISTERIO PUBLICO', 'PROCURADOR PUBLICO', 'ACTOR CIVIL', 'PARTE CIVIL', 'LITISCONSORTE', 'DEMANDANTE', 'DEMANDADO', 'DEMANDADA', 'DENUNCIANTE', 'DENUNCIADO', 'AGRAVIADO', 'AGRAVIADA', 'IMPUTADO', 'IMPUTADA', 'PROCESADO', 'INVESTIGADO', 'ACUSADO', 'SENTENCIADO', 'SOLICITANTE', 'EMPLAZADO', 'TERCERO', 'EJECUTANTE', 'EJECUTADO', 'ACREEDOR', 'DEUDOR', 'APELANTE', 'RECURRENTE', 'INTERVINIENTE', 'CAUSANTE'];
const ROLE_RE = ROLES.map(r => r.replace(/ /g, '\\s+')).join('|');
// Encabezados de sección: cortan valores para que no se mezcle un bloque con el siguiente.
const PARTS_HEADING = /PARTES\s+PROCESALES|PARTE\s+TIPO\s+DE\s+PERSONA|^\s*PARTES\s*$/im;
const TRACK_HEADING = /SEGUIMIENTO\s+DEL\s+EXPEDIENTE/i;
const BOUNDARIES = /PARTES\s+PROCESALES|SEGUIMIENTO\s+DEL\s+EXPEDIENTE|REPORTE\s+DE\s+EXPEDIENTE|NOTIFICACIONES/gi;

const UPPER: FieldKey[] = ['organo', 'distrito', 'juez', 'especialista', 'proceso', 'observacion', 'especialidad', 'materia', 'estado', 'etapa', 'ubicacion', 'motivoConclusion'];
const MONTHS: Record<string, string> = {ENERO: '01', FEBRERO: '02', MARZO: '03', ABRIL: '04', MAYO: '05', JUNIO: '06', JULIO: '07', AGOSTO: '08', SETIEMBRE: '09', SEPTIEMBRE: '09', OCTUBRE: '10', NOVIEMBRE: '11', DICIEMBRE: '12'};
const JUNK_LINE = /^(?:descargar(?:\s+documento)?|ver(?:\s+documento)?|imprimir|volver|resoluci[oó]n\s+digital)$/i;
const INDEX_LINE = /^\d{1,3}$/;

/** Quita tildes conservando la longitud, para que las posiciones coincidan con el texto original. */
function fold(s: string) { let out = ''; for (const ch of s) out += ch.length === 1 ? (ch.normalize('NFD')[0] ?? ch) : ch; return out; }
/** Mayúsculas sin tildes (conserva la Ñ): así «Pérez» del OCR y «PEREZ» del CEJ quedan iguales. */
export const plainUpper = (s: string) => s.toUpperCase().replace(/[ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛ]/g, c => c.normalize('NFD')[0]!);
const collapse = (s: string) => s.replace(/[\t ]+/g, ' ').replace(/ *\n */g, '\n').trim();
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Limpia el texto entre una etiqueta y la siguiente: sin dos puntos, guiones vacíos ni restos de botones. */
function cleanValue(raw: string, multiline = false, numeric = false) {
  const lines = collapse(raw.replace(/^\s*[:：]/, '')).split('\n').map(l => l.trim()).filter(l => l && !JUNK_LINE.test(l));
  while (lines.length > 1 && INDEX_LINE.test(lines[lines.length - 1]!)) lines.pop();
  if (!numeric && lines.length === 1 && INDEX_LINE.test(lines[0]!)) return ''; // la numeración del seguimiento no es un valor
  if (!multiline) lines.splice(1); // valor corto: solo su línea (la siguiente es otro dato)
  if (lines.length === 1 && /^-+$/.test(lines[0]!)) return '';
  return oneLine(lines.join(' ')).replace(/^[-–:]\s*/, '').trim();
}

/** dd/mm/aaaa [hh:mm], dd-mm-aaaa, dd.mm.aaaa o «5 de junio de 2024» → {fecha ISO, hora}. */
export function parseDate(value: string): {fecha: string; hora?: string} | undefined {
  const v = fold(value).toUpperCase();
  let d: string | undefined, m: string | undefined, y: string | undefined;
  const iso = v.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  const num = v.match(/(?<!\d)(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})(?!\d)/);
  if (iso) [y, m, d] = [iso[1], iso[2], iso[3]];
  else if (num) [d, m, y] = [num[1], num[2], num[3]];
  else { const txt = v.match(/(\d{1,2})\s+DE\s+([A-Z]+)\s+(?:DEL?\s+)?(\d{4})/); if (txt && MONTHS[txt[2]!]) [d, m, y] = [txt[1], MONTHS[txt[2]!], txt[3]]; }
  if (!d || !m || !y) return;
  const dd = d.padStart(2, '0'), mm = m.padStart(2, '0'), date = new Date(`${y}-${mm}-${dd}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== +dd || date.getUTCMonth() + 1 !== +mm) return;
  const t = v.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|A\.\s*M\.|P\.\s*M\.)?/);
  let hora: string | undefined;
  if (t) { let h = +t[1]!; const pm = t[3]?.startsWith('P'), am = t[3]?.startsWith('A'); if (pm && h < 12) h += 12; if (am && h === 12) h = 0; if (h < 24 && +t[2]! < 60) hora = `${String(h).padStart(2, '0')}:${t[2]}`; }
  return {fecha: `${y}-${mm}-${dd}`, hora};
}

const NUMBER_RE = /(\d{1,5})\s*-\s*(\d{4})\s*-\s*(\d{1,4})\s*-\s*(\d{4})\s*-\s*([A-Z]{2})\s*-\s*([A-Z]{2})\s*-\s*(\d{1,2})/i;
/** Número de expediente del PJ: 00123-2024-0-1801-JR-CI-01 (número-año-incidente-distrito-órgano-especialidad-juzgado). */
export function normalizeNumber(value: string) {
  const m = fold(value).toUpperCase().match(NUMBER_RE);
  if (!m) return;
  return [m[1]!.padStart(5, '0'), m[2], String(+m[3]!), m[4], m[5], m[6], m[7]!.padStart(2, '0')].join('-');
}
export const sameNumber = (a?: string | null, b?: string | null) => !!a && !!b && (normalizeNumber(a) ?? oneLine(a).toUpperCase()) === (normalizeNumber(b) ?? oneLine(b).toUpperCase());

/** Normaliza las casillas del expediente; se aplica igual a lo leído y a lo que el usuario corrige. */
export function normalizeFields(input: Record<string, unknown>, warnings: string[] = []): JudicialFields {
  const out: JudicialFields = {};
  for (const k of FIELD_KEYS) {
    const raw = typeof input[k] === 'string' ? oneLine(input[k] as string) : '';
    if (!raw || /^-+$/.test(raw)) continue;
    if (k === 'numero') { const n = normalizeNumber(raw); if (!n) warnings.push(`El número «${raw.slice(0, 60)}» no tiene el formato del Poder Judicial.`); out.numero = n ?? raw.toUpperCase().slice(0, 60); continue; }
    if (k === 'fechaInicio' || k === 'fechaConclusion') { const d = parseDate(raw); if (d) out[k] = d.fecha; else warnings.push(`Fecha no reconocida en ${k === 'fechaInicio' ? 'inicio' : 'conclusión'}: «${raw.slice(0, 40)}».`); continue; }
    out[k] = (UPPER.includes(k) ? plainUpper(raw) : raw).slice(0, k === 'sumilla' ? 2000 : 300);
  }
  return out;
}

export function normalizeParty(p: {rol?: unknown; tipoPersona?: unknown; nombre?: unknown}): JudicialParty | undefined {
  const rol = typeof p.rol === 'string' ? oneLine(fold(p.rol)).toUpperCase().slice(0, 60) : '';
  const nombre = typeof p.nombre === 'string' ? oneLine(p.nombre).replace(/\s+,/g, ',').replace(/,$/, '').replace(/^[-–:]\s*/, '') : '';
  const name = plainUpper(nombre).slice(0, 300);
  if (!rol || !name) return;
  const t = typeof p.tipoPersona === 'string' ? fold(p.tipoPersona).toUpperCase() : '';
  return {rol, nombre: name, ...(t.startsWith('NAT') ? {tipoPersona: 'NATURAL' as const} : t.startsWith('JUR') ? {tipoPersona: 'JURIDICA' as const} : {})};
}

export const actionKey = (a: {fecha: string; hora?: string; resolucion?: string; acto?: string; sumilla?: string}) =>
  createHash('sha256').update([a.fecha, a.hora ?? '', oneLine(a.resolucion ?? '').toUpperCase(), oneLine(a.acto ?? '').toUpperCase(), oneLine(a.sumilla ?? '').toUpperCase()].join('|')).digest('hex').slice(0, 24);

/** Normaliza una actuación (del lector o corregida por el usuario). Sin fecha válida no se acepta. */
export function normalizeAction(a: Record<string, unknown>): JudicialAction | undefined {
  const s = (k: string, max = 300) => typeof a[k] === 'string' ? oneLine(a[k] as string).slice(0, max) : '';
  const parsed = parseDate(s('fecha') + (s('hora') ? ' ' + s('hora') : ''));
  if (!parsed) return;
  const proveido = s('proveido') ? parseDate(s('proveido'))?.fecha : undefined;
  const fojas = s('fojas').match(/\d+/)?.[0];
  const base = {fecha: parsed.fecha, hora: parsed.hora, resolucion: plainUpper(s('resolucion', 60)) || undefined, tipoNotificacion: plainUpper(s('tipoNotificacion', 100)) || undefined, acto: plainUpper(s('acto', 100)) || undefined, fojas, proveido, sumilla: s('sumilla', 2000) || undefined, descripcion: s('descripcion', 2000) || undefined};
  const clean = Object.fromEntries(Object.entries(base).filter(([, v]) => v !== undefined && v !== '')) as Omit<JudicialAction, 'key'>;
  return {key: actionKey(clean as JudicialAction), ...clean};
}

type Hit = {key: Label['key'] | 'boundary'; scope: Label['scope'] | 'none'; start: number; end: number};
function scan(text: string, folded: string): Hit[] {
  const alt = LABELS.map((l, i) => `(?<l${i}>${l.re})`).join('|');
  // Etiqueta al inicio de palabra seguida de dos puntos; los roles de parte (DEMANDANTE :) también cuentan.
  const re = new RegExp(`(?<![\\p{L}\\d])(?:${alt}|(?<party>${ROLE_RE}))\\s*[:：]`, 'giu');
  const hits: Hit[] = [];
  for (const m of folded.matchAll(re)) {
    const g = m.groups!; const i = LABELS.findIndex((_, j) => g['l' + j] !== undefined);
    hits.push(i >= 0 ? {key: LABELS[i]!.key, scope: LABELS[i]!.scope, start: m.index!, end: m.index! + m[0].length} : {key: 'party', scope: 'case', start: m.index!, end: m.index! + m[0].length});
  }
  for (const m of folded.matchAll(BOUNDARIES)) hits.push({key: 'boundary', scope: 'none', start: m.index!, end: m.index! + m[0].length});
  hits.sort((a, b) => a.start - b.start);
  return hits.filter((h, i) => i === 0 || h.start >= hits[i - 1]!.end);
}

/** Tabla de partes copiada del CEJ: Parte | Tipo de persona | Ap. paterno o razón social | Ap. materno | Nombres. */
function tableParties(region: string): JudicialParty[] {
  const out: JudicialParty[] = [];
  for (const rawLine of region.split('\n')) {
    const line = rawLine.trim();
    if (!line || /TIPO\s+DE\s+PERSONA|APELLIDO|RAZON\s+SOCIAL/i.test(fold(line))) continue;
    const cells = line.split(/\t+| {2,}/).map(c => c.trim()).filter(Boolean);
    const f = fold(cells[0] ?? '').toUpperCase();
    const typeAt = cells.findIndex(c => /^(NATURAL|JURIDICA)$/i.test(fold(c)));
    if (cells.length >= 3 && typeAt === 1) {
      const juridica = /^JUR/i.test(fold(cells[1]!)), names = cells.slice(2);
      const nombre = juridica || names.length < 3 ? names.join(' ') : `${names[0]} ${names[1]}, ${names.slice(2).join(' ')}`;
      const p = normalizeParty({rol: cells[0], tipoPersona: cells[1], nombre}); if (p) out.push(p); continue;
    }
    const m = fold(line).toUpperCase().match(new RegExp(`^(${ROLE_RE})\\s+(?:(NATURAL|JURIDICA)\\s+)?(.+)$`));
    if (m && f) { const p = normalizeParty({rol: m[1], tipoPersona: m[2], nombre: line.slice(line.length - m[3]!.length)}); if (p) out.push(p); }
  }
  return out;
}

export function parseJudicialText(input: string): JudicialDraft {
  const text = input.replace(/\r\n?/g, '\n').replace(/[   ]/g, ' ').normalize('NFC').slice(0, 200000);
  const folded = fold(text);
  const warnings: string[] = [];
  const hits = scan(text, folded);
  const value = (i: number) => cleanValue(text.slice(hits[i]!.end, hits[i + 1]?.start ?? text.length), ['sumilla', 'descripcion', 'observacion'].includes(hits[i]!.key), ['fojas', 'resolucion'].includes(hits[i]!.key));

  // Secciones: ficha (antes de partes/seguimiento), partes y seguimiento.
  const partsAt = folded.search(PARTS_HEADING), trackHeading = folded.search(TRACK_HEADING);
  const firstAction = hits.find(h => h.key === 'fechaResolucion' || h.key === 'fechaIngreso')?.start ?? -1;
  const trackAt = trackHeading >= 0 ? trackHeading : firstAction;
  const headerEnd = Math.min(...[partsAt, trackAt, text.length].filter(n => n >= 0));

  const fieldsRaw: Record<string, string> = {}, parties: JudicialParty[] = [];
  type Entry = Partial<Record<ActionKey, string>>;
  const entries: Entry[] = []; let current: Entry = {};
  hits.forEach((h, i) => {
    if (h.key === 'boundary') return;
    const inTrack = trackAt >= 0 && h.start >= trackAt;
    if (h.key === 'party') { if (!inTrack) { const label = folded.slice(h.start, h.end).replace(/[:：\s]+$/, ''); const p = normalizeParty({rol: label, nombre: value(i)}); if (p) parties.push(p); } return; }
    if (!inTrack) {
      // Ficha: solo etiquetas del expediente; la sumilla fuera del seguimiento es la del expediente.
      if (h.scope === 'action' || (h.key === 'sumilla' && h.start >= headerEnd)) return;
      const k = h.key as FieldKey; const v = value(i);
      if (v && !fieldsRaw[k]) fieldsRaw[k] = v; // la primera aparición manda (las cédulas repiten encabezados)
      return;
    }
    if (h.scope === 'case') return;
    const k = h.key as ActionKey, v = value(i);
    const isStart = k === 'fechaResolucion' || k === 'fechaIngreso';
    const onlyDates = Object.keys(current).every(x => x === 'fechaResolucion' || x === 'fechaIngreso');
    if (Object.keys(current).length && ((isStart && !onlyDates) || k in current)) { entries.push(current); current = {}; }
    if (v) current[k] = v; else if (!(k in current)) current[k] = '';
  });
  if (Object.keys(current).length) entries.push(current);
  if (partsAt >= 0) parties.push(...tableParties(text.slice(partsAt, trackAt > partsAt ? trackAt : text.length)));

  if (!fieldsRaw.numero) { const n = text.match(NUMBER_RE); if (n) fieldsRaw.numero = n[0]; }
  const fields = normalizeFields(fieldsRaw, warnings);
  if (!fields.numero) warnings.push('No se encontró el número de expediente.');

  const seen = new Set<string>(), uniqueParties = parties.filter(p => { const k = p.rol + '|' + p.nombre; if (seen.has(k)) return false; seen.add(k); return true; });
  const actions: JudicialAction[] = [], keys = new Set<string>();
  let undated = 0;
  for (const e of entries) {
    const a = normalizeAction({...e, fecha: e.fechaResolucion || e.fechaIngreso || ''});
    if (!a) { if (Object.values(e).some(Boolean)) undated++; continue; }
    if (keys.has(a.key)) continue; keys.add(a.key); actions.push(a);
  }
  if (undated) warnings.push(`${undated} movimiento(s) sin fecha reconocible no se incluyeron.`);
  actions.sort((a, b) => (a.fecha + (a.hora ?? '')).localeCompare(b.fecha + (b.hora ?? '')));
  return {fields, parties: uniqueParties, actions, recognized: Object.keys(fields).length + uniqueParties.length + actions.length, warnings};
}
