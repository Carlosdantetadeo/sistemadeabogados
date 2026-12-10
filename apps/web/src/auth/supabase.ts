// Supabase Auth por REST, sin SDK: correo + contraseña y MFA TOTP. Los tokens solo viven en memoria
// durante el inicio de sesión y se cambian enseguida por la sesión propia de la API.
import {ApiError, request} from '../api/client';

interface Config { url: string; publishableKey: string }
let config: Promise<Config> | null = null;
const getConfig = () => (config ??= request<Config>('/auth/supabase/config').catch(e => { config = null; throw e; }));

async function call<T>(path: string, {method = 'POST', token, body}: {method?: string; token?: string; body?: unknown} = {}): Promise<T> {
  const c = await getConfig();
  const headers: Record<string, string> = {apikey: c.publishableKey, 'Content-Type': 'application/json'};
  if (token) headers.Authorization = 'Bearer ' + token;
  let r: Response;
  try { r = await fetch(c.url + '/auth/v1' + path, {method, headers, body: body ? JSON.stringify(body) : undefined}); }
  catch { throw new ApiError(0, 'NETWORK', 'No se pudo contactar con el servicio de identidad.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m: string = data.error_description || data.msg || data.message || '';
    const msg = /invalid login credentials/i.test(m) ? 'Correo o contraseña incorrectos.'
      : /email not confirmed/i.test(m) ? 'Confirma tu correo antes de entrar.'
      : /invalid totp|invalid.*code|expired/i.test(m) ? 'Código incorrecto o vencido. Escribe el código actual de tu app.'
      : /rate|too many/i.test(m) ? 'Demasiados intentos. Espera unos minutos.'
      : m || 'No se pudo verificar la identidad.';
    throw new ApiError(r.status, data.error_code || 'AUTH', msg);
  }
  return data as T;
}

interface Factor { id: string; factor_type: string; status: 'verified' | 'unverified' }
interface TokenResponse { access_token: string; user?: { factors?: Factor[] } }
export interface Enrollment { factorId: string; qr: string; secret: string }

export type LoginStep = { kind: 'done' } | { kind: 'mfa'; token: string; factorId: string } | { kind: 'enroll'; token: string; enrollment: Enrollment };

const exchangeErrors: Record<string, string> = {
  ACCOUNT_NOT_APPROVED: 'Tu cuenta no está habilitada en el estudio. Pide a superadministración que registre tu correo.',
  ACCOUNT_DISABLED: 'Tu cuenta del estudio está desactivada.',
  EMAIL_NOT_VERIFIED: 'Confirma tu correo antes de entrar.',
  INVALID_ORIGIN: 'Este sitio no está autorizado para iniciar sesión (APP_ORIGIN).',
  SUPABASE_NOT_CONFIGURED: 'El inicio de sesión no está configurado en el servidor.',
};
async function exchange(accessToken: string) {
  try { await request('/auth/supabase/exchange', {method: 'POST', body: {accessToken}}); }
  catch (e) { const err = e as ApiError; if (exchangeErrors[err.code]) throw new ApiError(err.status, err.code, exchangeErrors[err.code]!); throw e; }
}

/**
 * El QR se genera aquí a partir del enlace estándar otpauth:// (no se usa la imagen de Supabase,
 * que llega en un formato que algunos navegadores no dibujan).
 */
export function otpauthUri(secret: string, account: string, uri?: string) {
  if (uri && uri.startsWith('otpauth://')) return uri;
  return `otpauth://totp/${encodeURIComponent('LeixDei:' + account)}?secret=${encodeURIComponent(secret)}&issuer=LeixDei&algorithm=SHA1&digits=6&period=30`;
}

async function enroll(token: string, email: string): Promise<Enrollment> {
  const u = await call<{ factors?: Factor[] }>('/user', {method: 'GET', token});
  for (const f of (u.factors || []).filter(f => f.status !== 'verified')) await call('/factors/' + f.id, {method: 'DELETE', token}).catch(() => undefined);
  const e = await call<{ id: string; totp: { qr_code: string; secret: string; uri?: string } }>('/factors', {token, body: {factor_type: 'totp', friendly_name: 'LeixDei ' + new Date().toISOString().slice(0, 16), issuer: 'LeixDei'}});
  const {toDataURL} = await import('qrcode');
  const qr = await toDataURL(otpauthUri(e.totp.secret, email.trim(), e.totp.uri), {errorCorrectionLevel: 'M', margin: 2, width: 240});
  return {factorId: e.id, qr, secret: e.totp.secret};
}

/** Paso 1: correo y contraseña. Decide si falta MFA (verificar o registrar) o si ya hay sesión. */
export async function signIn(email: string, password: string): Promise<LoginStep> {
  const s = await call<TokenResponse>('/token?grant_type=password', {body: {email: email.trim(), password}});
  const factor = (s.user?.factors || []).find(f => f.factor_type === 'totp' && f.status === 'verified');
  if (factor) return {kind: 'mfa', token: s.access_token, factorId: factor.id};
  try { await exchange(s.access_token); return {kind: 'done'}; }
  catch (e) { if ((e as ApiError).code === 'MFA_REQUIRED') return {kind: 'enroll', token: s.access_token, enrollment: await enroll(s.access_token, email)}; throw e; }
}

/** Paso 2: código TOTP de la app (para un factor ya registrado o recién creado). */
export async function verifyCode(token: string, factorId: string, code: string) {
  const ch = await call<{ id: string }>(`/factors/${factorId}/challenge`, {token});
  const v = await call<{ access_token: string }>(`/factors/${factorId}/verify`, {token, body: {challenge_id: ch.id, code: code.trim()}});
  await exchange(v.access_token);
}

/** Enlace de Supabase (invitación o contraseña nueva): lee el token del fragmento de la URL y lo borra. */
export function linkFromUrl(): {token: string; type: string} | {error: string} | null {
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  if (h.get('error_description') || h.get('error')) {
    history.replaceState(null, '', window.location.pathname);
    return {error: /expired|invalid/i.test(h.get('error_description') ?? h.get('error_code') ?? '') ? 'El enlace venció o ya se usó. Pide a la administración del estudio un enlace nuevo.' : 'El enlace no es válido. Pide uno nuevo a la administración del estudio.'};
  }
  const token = h.get('access_token'), type = h.get('type') ?? '';
  if (!token || !['invite', 'recovery', 'magiclink', 'signup'].includes(type)) return null;
  history.replaceState(null, '', window.location.pathname);
  return {token, type};
}

/** Guarda la contraseña nueva con el token del enlace y devuelve el correo de la cuenta. */
export async function setPassword(token: string, password: string) {
  const u = await call<{email: string}>('/user', {method: 'PUT', token, body: {password}});
  return u.email;
}
