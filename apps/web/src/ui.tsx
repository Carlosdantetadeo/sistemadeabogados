import {createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type SelectHTMLAttributes} from 'react';
import {ApiError} from './api/client';

// ---------- Carga de datos ----------
export interface Loaded<T> { data: T | undefined; error: string; loading: boolean; reload: () => void }
/** Carga asíncrona con cancelación al desmontar o al cambiar las dependencias. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data: T | undefined; error: string; loading: boolean }>({data: undefined, error: '', loading: true});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setState(s => ({...s, loading: true, error: ''}));
    load(ctrl.signal).then(data => { if (!ctrl.signal.aborted) setState({data, error: '', loading: false}); })
      .catch(e => { if (!ctrl.signal.aborted && (e as Error).name !== 'AbortError') setState(s => ({...s, error: (e as Error).message, loading: false})); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return {...state, reload: useCallback(() => setTick(t => t + 1), [])};
}

// ---------- Estructura ----------
export function Page({eyebrow, title, description, actions, children}: { eyebrow?: string; title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = (typeof title === 'string' ? title + ' · ' : '') + 'LeixDei'; }, [title]);
  return <>
    <div className="page-head"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="actions">{actions}</div>}</div>
    {children}
  </>;
}
export function Card({title, action, children, className = ''}: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{(title || action) && <div className="card-head">{title && <h2>{title}</h2>}{action}</div>}{children}</section>;
}
export const Tag = ({children, tone = ''}: { children: ReactNode; tone?: '' | 'gold' | 'blue' | 'red' }) => <span className={'tag ' + tone}>{children}</span>;
export const Note = ({children}: { children: ReactNode }) => <div className="note">{children}</div>;
export function Button({children, onClick, secondary, type = 'button', disabled, label}: { children: ReactNode; onClick?: () => void; secondary?: boolean; type?: 'button' | 'submit'; disabled?: boolean; label?: string }) {
  return <button type={type} className={'button' + (secondary ? ' secondary' : '')} onClick={onClick} disabled={disabled} aria-label={label}>{children}</button>;
}

export const Loading = ({text = 'Cargando…'}: { text?: string }) => <div className="state-box" role="status"><span className="spinner" aria-hidden="true" />{text}</div>;
export function ErrorBox({message, retry}: { message: string; retry?: () => void }) {
  return <div className="state-box error" role="alert"><span>{message}</span>{retry && <Button secondary onClick={retry}>Reintentar</Button>}</div>;
}
export const Empty = ({title, children}: { title: string; children?: ReactNode }) => <div className="project-empty"><h3>{title}</h3>{children && <p>{children}</p>}</div>;
/** Muestra carga/error y, cuando hay datos, el contenido. */
export function Async<T>({state, children, loadingText}: { state: Loaded<T>; children: (data: T) => ReactNode; loadingText?: string }) {
  if (state.error && state.data === undefined) return <ErrorBox message={state.error} retry={state.reload} />;
  if (state.data === undefined) return <Loading text={loadingText} />;
  return <>{state.error && <ErrorBox message={state.error} retry={state.reload} />}{children(state.data)}</>;
}

// ---------- Avisos ----------
const ToastCtx = createContext<(msg: string) => void>(() => undefined);
export function ToastProvider({children}: { children: ReactNode }) {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => { setMsg(m); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(''), 4500); }, []);
  return <ToastCtx.Provider value={show}>{children}<div id="toast" role="status" aria-live="polite" hidden={!msg}>{msg}</div></ToastCtx.Provider>;
}
export const useToast = () => useContext(ToastCtx);

// ---------- Diálogo con formulario ----------
/**
 * Diálogo modal nativo. `onSubmit` recibe los datos; si lanza un error, se muestra y el diálogo sigue abierto.
 * Devuelve true/undefined para cerrar.
 */
export function FormDialog({title, open, onClose, onSubmit, submitLabel = 'Guardar', children, wide}: {
  title: string; open: boolean; onClose: () => void; onSubmit: (f: FormData) => Promise<void | false> | void | false; submitLabel?: string; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) { setError(''); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return;
    setError(''); setBusy(true);
    try { const r = await onSubmit(new FormData(e.currentTarget)); if (r !== false) onClose(); }
    catch (err) { setError(err instanceof ApiError || err instanceof Error ? err.message : 'No se pudo completar.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby="dialog-title" onClose={onClose} onCancel={e => { if (busy) e.preventDefault(); }}>
    {open && <form onSubmit={submit} noValidate={false}>
      <div className="modal-head"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-btn" aria-label="Cerrar diálogo" onClick={onClose}>×</button></div>
      {children}
      <p id="form-error" role="alert">{error}</p>
      <div className="modal-footer"><Button secondary onClick={onClose} disabled={busy}>Cancelar</Button><Button type="submit" disabled={busy}>{busy ? 'Guardando…' : submitLabel}</Button></div>
    </form>}
  </dialog>;
}
/** Error de validación del formulario que se muestra en el diálogo. */
export const invalid = (msg: string): never => { throw new Error(msg); };

/** Campo de texto con la misma estructura que Select (etiqueta arriba, control a todo el ancho) para que los formularios queden alineados. */
export function Field({label, name, type = 'text', defaultValue, required, hint, className = '', ...rest}: { label: string; name: string; type?: string; defaultValue?: string; required?: boolean; hint?: string; className?: string } & Record<string, unknown>) {
  const id = useId();
  return <div className={'field ' + className}><label htmlFor={id}>{label}</label>{hint && <small className="hint">{hint}</small>}<input id={id} name={name} type={type} defaultValue={defaultValue} required={required} {...rest} /></div>;
}
/** Desplegable con etiqueta asociada por id: el nombre accesible es solo la etiqueta, sin la opción elegida. */
export function Select({label, className = '', children, ...rest}: { label: ReactNode; className?: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return <div className={'field ' + className}><label htmlFor={id}>{label}</label><select id={id} {...rest}>{children}</select></div>;
}
export function Reason({label = 'Motivo', optional = false}: { label?: string; optional?: boolean }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{optional ? label + ' (opcional)' : label}</label><textarea id={id} name="reason" required={!optional} minLength={optional ? undefined : 5} maxLength={500} /></div>;
}

export function Pager({page, pages, total, onPage, unit}: { page: number; pages: number; total: number; onPage: (p: number) => void; unit: string }) {
  if (total === 0) return null;
  return <div className="pagination"><span>{total} {unit}</span><div className="actions">
    <Button secondary disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button><span>Página {page} de {pages}</span>
    <Button secondary disabled={page >= pages} onClick={() => onPage(page + 1)}>Siguiente</Button></div></div>;
}
