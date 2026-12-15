import {useEffect, useRef, useState, type FormEvent} from 'react';
import {linkFromUrl, setPassword, signIn, verifyCode, type Enrollment} from '../auth/supabase';
import {useSession} from '../auth/session';

type Step = { kind: 'password' } | { kind: 'newPassword'; token: string; recovery: boolean } | { kind: 'mfa'; token: string; factorId: string } | { kind: 'enroll'; token: string; enrollment: Enrollment };

export function Login() {
  const {refresh, notice} = useSession();
  const [link] = useState(linkFromUrl);
  const [step, setStep] = useState<Step>(link && 'token' in link ? {kind: 'newPassword', token: link.token, recovery: link.type === 'recovery'} : {kind: 'password'});
  const [error, setError] = useState(link && 'error' in link ? link.error : '');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const focusRef = useRef<HTMLInputElement>(null);
  useEffect(() => { document.title = 'Entrar · LeixDei'; focusRef.current?.focus(); }, [step.kind]);

  async function run(fn: () => Promise<void>) {
    setError(''); setBusy(true);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  function submitPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    run(async () => {
      const next = await signIn(String(f.get('email')), String(f.get('password')));
      if (next.kind === 'done') await refresh(); else setStep(next);
    });
  }
  function submitNewPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget), p = String(f.get('password')), p2 = String(f.get('password2'));
    if (step.kind !== 'newPassword') return;
    if (p.length < 8) { setError('La contraseña debe tener al menos 8 caracteres.'); return; }
    if (p !== p2) { setError('Las contraseñas no coinciden.'); return; }
    run(async () => {
      const email = await setPassword(step.token, p);
      const next = await signIn(email, p);
      if (next.kind === 'done') await refresh(); else setStep(next);
    });
  }
  function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const code = String(new FormData(e.currentTarget).get('code'));
    if (step.kind === 'password' || step.kind === 'newPassword') return;
    const factorId = step.kind === 'mfa' ? step.factorId : step.enrollment.factorId;
    run(async () => { await verifyCode(step.token, factorId, code); await refresh(); });
  }
  const codeField = <label>Código de 6 dígitos<input ref={focusRef} name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>;

  return <div className="login">
    <div className="login-card">
      <div className="brand login-brand"><span className="brand-icon">L</span><span>LeixDei<small>ESTUDIO JURÍDICO</small></span></div>
      {notice && step.kind === 'password' && <p className="login-notice" role="status">{notice}</p>}
      {step.kind === 'newPassword' && <form onSubmit={submitNewPassword}>
        <h1>{step.recovery ? 'Crea una contraseña nueva' : 'Bienvenida o bienvenido a LeixDei'}</h1>
        <p className="login-help">{step.recovery ? 'Elige una contraseña nueva para entrar.' : 'Crea la contraseña con la que entrarás al estudio.'} Usa al menos 8 caracteres.</p>
        <label>Contraseña nueva<input ref={focusRef} name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        <label>Repite la contraseña<input name="password2" type="password" required minLength={8} autoComplete="new-password" /></label>
        <p className="form-error" role="alert">{error}</p>
        <button className="button wide" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar y entrar'}</button>
      </form>}
      {step.kind === 'password' && <form onSubmit={submitPassword}>
        <h1>Entrar al estudio</h1>
        {window.location.pathname === '/conectar-claude' && <p className="login-claude">Claude te trajo aquí: entra con tu cuenta de LeixDei para conectarlo. Después solo pulsas «Permitir solo lectura».</p>}
        <label>Correo<input ref={focusRef} name="email" type="email" required autoComplete="username" /></label>
        <label>Contraseña<input name="password" type="password" required autoComplete="current-password" /></label>
        <p className="form-error" role="alert">{error}</p>
        <button className="button wide" type="submit" disabled={busy}>{busy ? 'Verificando…' : 'Entrar'}</button>
        <p className="login-help">El personal del estudio completa la verificación en dos pasos con una app de autenticación. La sesión se cierra tras 30 minutos sin actividad.</p>
      </form>}
      {step.kind === 'mfa' && <form onSubmit={submitCode}>
        <h1>Verificación en dos pasos</h1>
        <p className="login-help">Abre tu app de autenticación y escribe el código actual de LeixDei.</p>
        {codeField}
        <p className="form-error" role="alert">{error}</p>
        <button className="button wide" type="submit" disabled={busy}>{busy ? 'Verificando…' : 'Verificar'}</button>
        <button className="link-button" type="button" onClick={() => { setStep({kind: 'password'}); setError(''); }}>Usar otra cuenta</button>
      </form>}
      {step.kind === 'enroll' && <form onSubmit={submitCode}>
        <h1>Activa la verificación en dos pasos</h1>
        <ol className="enroll-steps">
          <li>Instala en tu celular <strong>Google Authenticator</strong> o <strong>Microsoft Authenticator</strong> (gratis).</li>
          <li>En la app pulsa <strong>+</strong> → <strong>Escanear un código QR</strong> y apunta a este código:</li>
        </ol>
        <div className="live-qr"><img alt="Código QR para registrar LeixDei en tu app de autenticación" src={step.enrollment.qr} /></div>
        <details className="enroll-manual">
          <summary>¿No puedes escanear? Escribe la clave a mano</summary>
          <p>En la app pulsa <strong>+</strong> → <strong>Ingresar clave de configuración</strong>. Nombre: <strong>LeixDei</strong>. Clave (sin espacios), tipo <strong>basado en el tiempo</strong>:</p>
          <p className="live-secret"><code>{step.enrollment.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            <button className="link-button" type="button" onClick={() => { void navigator.clipboard?.writeText(step.enrollment.secret).then(() => setCopied(true)); }}>{copied ? 'Copiada' : 'Copiar clave'}</button></p>
        </details>
        <ol className="enroll-steps" start={3}><li>Escribe aquí el código de 6 dígitos que muestra la app para LeixDei (cambia cada 30 segundos).</li></ol>
        {codeField}
        <p className="form-error" role="alert">{error}</p>
        <button className="button wide" type="submit" disabled={busy}>{busy ? 'Verificando…' : 'Activar y entrar'}</button>
      </form>}
    </div>
  </div>;
}
