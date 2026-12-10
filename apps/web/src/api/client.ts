// Cliente de la API del estudio. La sesión vive en cookies propias de la API (HttpOnly) y las
// mutaciones llevan el token CSRF. El navegador nunca guarda tokens de Supabase.
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

type Listener = () => void;
const expiredListeners = new Set<Listener>();
/** Se avisa cuando la API responde 401: la sesión terminó o fue revocada. */
export function onSessionExpired(fn: Listener) { expiredListeners.add(fn); return () => { expiredListeners.delete(fn); }; }

function csrfCookie() {
  const m = document.cookie.match(/(?:^|;\s*)csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
async function csrfToken() {
  const fromCookie = csrfCookie();
  if (fromCookie) return fromCookie;
  const r = await fetch('/auth/csrf', {credentials: 'same-origin'});
  return r.ok ? (await r.json()).csrfToken as string : '';
}

const friendly: Record<string, string> = {
  NETWORK: 'No se pudo contactar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  VERSION_CONFLICT: 'Otra persona cambió este registro mientras lo editabas. Recarga y vuelve a intentarlo.',
  RATE_LIMITED: 'Demasiadas solicitudes seguidas. Espera un momento.',
  NOT_IMPLEMENTED: 'Esta función todavía no está disponible.',
};

export interface RequestOptions { method?: 'GET' | 'POST' | 'PATCH' | 'PUT'; body?: unknown; idempotent?: boolean; signal?: AbortSignal }

export async function request<T>(path: string, {method = 'GET', body, idempotent, signal}: RequestOptions = {}): Promise<T> {
  const auth = path.startsWith('/auth/');
  const headers: Record<string, string> = {Accept: 'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrfToken();
  // Las altas sensibles (accesos, cobros, aprobaciones…) exigen una clave idempotente; se envía en todo POST
  // de la API: una por envío, y el formulario bloquea el doble clic mientras espera.
  if (idempotent || (method === 'POST' && !auth)) headers['Idempotency-Key'] = crypto.randomUUID();
  let r: Response;
  try {
    r = await fetch(auth ? path : '/api/v1' + path, {method, credentials: 'same-origin', headers, signal, body: body === undefined ? undefined : JSON.stringify(body)});
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', friendly.NETWORK);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !auth) expiredListeners.forEach(fn => fn());
    const code = data.code || 'ERROR';
    throw new ApiError(r.status, code, friendly[code] || data.message || 'La solicitud no se pudo completar.');
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, {signal}),
  post: <T>(path: string, body: unknown, idempotent = false) => request<T>(path, {method: 'POST', body, idempotent}),
  patch: <T>(path: string, body: unknown) => request<T>(path, {method: 'PATCH', body}),
};

export interface Page<T> { items: T[]; nextCursor: string | null; totalAuthorized?: number }

/** Recorre las páginas de una lista (100 por página) hasta `max` páginas. */
export async function all<T>(path: string, max = 20, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null, n = 0;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const page: Page<T> = await api.get<Page<T>>(`${path}${sep}limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`, signal);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && ++n < max);
  return items;
}

/** Construye una query string omitiendo valores vacíos. */
export function qs(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? '?' + s : '';
}

async function failure(r: Response): Promise<never> {
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) expiredListeners.forEach(fn => fn());
  const code = data.code || 'ERROR';
  throw new ApiError(r.status, code, friendly[code] || data.message || 'La solicitud no se pudo completar.');
}

/** Descarga un archivo privado por tramos de 1 MiB (la API autoriza cada tramo) y lo devuelve como Blob. */
export async function download(path: string, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const parts: ArrayBuffer[] = [];
  let start = 0, total = 1, type = 'application/octet-stream';
  while (start < total) {
    let r: Response;
    try { r = await fetch('/api/v1' + path, {credentials: 'same-origin', headers: {Range: `bytes=${start}-`}}); }
    catch { throw new ApiError(0, 'NETWORK', friendly.NETWORK); }
    if (!r.ok) await failure(r);
    type = (r.headers.get('Content-Type') || type).split(';')[0];
    const buf = await r.arrayBuffer();
    const range = r.headers.get('Content-Range');
    total = range ? Number(range.split('/')[1]) : buf.byteLength;
    if (!buf.byteLength) break;
    parts.push(buf); start += buf.byteLength; onProgress?.(start, total);
  }
  return new Blob(parts, {type});
}

/** Sube el archivo directo al almacenamiento privado con la dirección firmada que entregó la API. */
export async function putFile(upload: {url: string; method?: string; headers?: Record<string, string>}, file: Blob) {
  let r: Response;
  try { r = await fetch(upload.url, {method: upload.method ?? 'PUT', headers: upload.headers, body: file}); }
  catch { throw new ApiError(0, 'NETWORK', 'No se pudo enviar el archivo al almacenamiento. Revisa tu conexión e inténtalo de nuevo.'); }
  if (!r.ok) throw new ApiError(r.status, 'STORAGE', 'El almacenamiento rechazó el archivo. Inténtalo de nuevo.');
}

/** Guarda un Blob como archivo en el equipo. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
