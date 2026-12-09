import {useEffect, useRef, useState, type FormEvent} from 'react';
import {signIn, verifyCode, type Enrollment} from '../auth/supabase';
import {useSession} from '../auth/session';

type Step = { kind: 'password' } | { kind: 'mfa'; token: string; factorId: string } | { kind: 'enroll'; token: string; enrollment: Enrollment };

export function Login() {
  const {refresh, notice} = useSession();
  const [step, setStep] = useState<Step>({kind: 'password'});
  const [error, setError] = useState('');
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
  function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const code = String(new FormData(e.currentTarget).get('code'));
    if (step.kind === 'password') return;
    const factorId = step.kind === 'mfa' ? step.factorId : step.enrollment.factorId;
    run(async () => { await verifyCode(step.token, factorId, code); await refresh(); });
  }
  const codeField = <label>Código de 6 dígitos<input ref={focusRef} name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>;

  return <div className="login">
    <div className="login-card">
      <div className="brand login-brand"><span className="brand-icon">L</span><span>LeixDei<small>ESTUDIO JURÍDICO</small></span></div>
      {notice && step.kind === 'password' && <p className="login-notice" role="status">{notice}</p>}
      {step.kind === 'password' && <form onSubmit={submitPassword}>
        <h1>Entrar al estudio</h1>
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
