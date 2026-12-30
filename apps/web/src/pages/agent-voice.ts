// Voz del agente en el equipo (D10, opción 2): la app graba y la API transcribe con Azure; la respuesta llega en MP3
// (Azure, voz peruana). No se usa el dictado del navegador (manda el audio a Apple o Google) y, de respaldo, solo se
// usan voces LOCALES del equipo (nunca las voces «en línea» de Chrome, que mandan el texto a Google).

// ---------- Grabación: WAV μ-law a 16 kHz (16 KB por segundo; 30 s ≈ 640 KB en base64) ----------
const RATE = 16000;
export const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext || (window as any).webkitAudioContext);

function muLaw(sample: number) {
  const BIAS = 0x84, CLIP = 32635;
  let s = Math.max(-1, Math.min(1, sample)) * 32767;
  const sign = s < 0 ? 0x80 : 0; if (s < 0) s = -s;
  s = Math.min(s, CLIP) + BIAS;
  let exp = 7; for (let mask = 0x4000; (s & mask) === 0 && exp > 0; exp--, mask >>= 1) { /* busca el segmento */ }
  const mant = (s >> (exp + 3)) & 0x0f;
  return ~(sign | (exp << 4) | mant) & 0xff;
}
/** Convierte muestras (a la frecuencia del equipo) en un WAV μ-law mono de 16 kHz. */
export function encodeWav(chunks: Float32Array[], inputRate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const ratio = inputRate / RATE, length = Math.floor(total / ratio);
  const flat = new Float32Array(total); let o = 0; for (const c of chunks) { flat.set(c, o); o += c.length; }
  const buffer = new ArrayBuffer(46 + length), view = new DataView(buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 38 + length, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 18, true); view.setUint16(20, 7, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); view.setUint16(36, 0, true);
  text(38, 'data'); view.setUint32(42, length, true);
  for (let i = 0; i < length; i++) {
    // promedio simple de las muestras que caen en cada muestra de salida (evita ruido al bajar la frecuencia)
    const from = Math.floor(i * ratio), to = Math.min(total, Math.floor((i + 1) * ratio)) || from + 1;
    let sum = 0; for (let j = from; j < to; j++) sum += flat[j]!; view.setUint8(46 + i, muLaw(sum / Math.max(1, to - from)));
  }
  return new Blob([buffer], {type: 'audio/wav'});
}

export interface Recorder { stop(): Promise<Blob>; cancel(): void }
/** Empieza a grabar el micrófono. stop() devuelve el WAV. */
export async function startRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true}});
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  const ctx: AudioContext = new Ctx();
  await ctx.resume().catch(() => undefined);
  const source = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  node.onaudioprocess = e => { chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  source.connect(node); node.connect(ctx.destination);
  const close = () => { node.disconnect(); source.disconnect(); stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => undefined); };
  return {
    async stop() { close(); return encodeWav(chunks, ctx.sampleRate); },
    cancel: close,
  };
}

// ---------- Reproducción ----------
let player: HTMLAudioElement | null = null;
let playerUrl = '';
// WAV de silencio (0,05 s) para «desbloquear» el audio en iOS dentro de un toque del usuario.
const silence = () => URL.createObjectURL(encodeWav([new Float32Array(800)], RATE));

/** iOS solo deja reproducir audio si se «desbloquea» dentro de un toque: se llama en cada toque de preguntar. */
export function unlockAudio() {
  try {
    player ??= new Audio();
    if (!player.paused) return;
    const url = silence(); player.src = url; player.play().catch(() => undefined).finally(() => URL.revokeObjectURL(url));
  } catch { /* sin audio */ }
}

export function stopSpeaking() {
  try { player?.pause(); } catch { /* nada */ }
  try { window.speechSynthesis?.cancel(); } catch { /* nada */ }
}

/** Reproduce el MP3 de Azure. Devuelve false si no se pudo (y entonces se usa la voz local). */
export async function playMp3(base64: string): Promise<boolean> {
  try {
    stopSpeaking();
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    if (playerUrl) URL.revokeObjectURL(playerUrl);
    playerUrl = URL.createObjectURL(new Blob([bytes], {type: 'audio/mpeg'}));
    player ??= new Audio();
    player.src = playerUrl;
    await player.play();
    return true;
  } catch { return false; }
}

/** Solo voces que funcionan dentro del equipo (localService); las «en línea» mandarían el texto a terceros. */
export function localSpanishVoice(): SpeechSynthesisVoice | undefined {
  const voices = (window.speechSynthesis?.getVoices() ?? []).filter(v => v.localService && v.lang.toLowerCase().startsWith('es'));
  return ['es-PE', 'es-US', 'es-MX', 'es-419', 'es-ES'].map(l => voices.find(v => v.lang.replace('_', '-') === l)).find(Boolean) ?? voices[0];
}
/** Voz local de respaldo. Devuelve false si el equipo no tiene una voz local en español (no se habla). */
export function speakLocally(text: string): boolean {
  const s = window.speechSynthesis; if (!s || !text) return false;
  const v = localSpanishVoice(); if (!v) return false;
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; u.rate = 1.02;
  s.speak(u);
  return true;
}
// Algunas listas de voces cargan tarde (Chrome): se piden una vez al abrir la página.
export function warmVoices() { try { window.speechSynthesis?.getVoices(); } catch { /* sin voz */ } }

export const toBase64 = (blob: Blob) => new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });
