import {useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {ApiError, all, api, qs} from '../api/client';
import type {BillingStatus, CaseFinanceView, CostView, FinanceSummary, InstallmentStatusView, ReceivableView, ReceiptStatusView} from '../api/types';
import {useSession} from '../auth/session';
import {costCategory, documentTypes, fmtDay, fmtMoney, installmentKind, isDirection, toMoney, today, addDays} from '../labels';
import {Async, Button, Card, Empty, Field, FormDialog, Note, Page, Reason, Select, Tag, invalid, useLoad, useToast} from '../ui';
import {QuickButton} from '../QuickView';

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const money = (f: FormData, k: string, label: string) => toMoney(text(f, k)) ?? invalid(`${label}: escribe un importe válido, por ejemplo 1500 o 1500.50.`);
const optionalMoney = (f: FormData, k: string, label: string) => text(f, k) ? money(f, k, label) : undefined;
const currencies = [['PEN', 'Soles (S/)'], ['USD', 'Dólares (US$)']];

const installmentTag = (i: InstallmentStatusView) =>
  i.status === 'cancelled' ? <Tag>Anulada</Tag> : i.status === 'paid' ? <Tag tone="blue">Pagada</Tag> : i.overdue ? <Tag tone="red">Vencida</Tag> : i.status === 'partial' ? <Tag tone="gold">Pago parcial</Tag> : <Tag tone="gold">Pendiente</Tag>;
const costTags = (c: CostView) => <>
  {c.approval === 'registered' && <Tag tone="gold">Por aprobar</Tag>}
  {c.approval === 'rejected' && <Tag tone="red">Rechazado</Tag>}
  {c.approval === 'approved' && c.billing === 'pending' && (c.reimbursable === false ? <Tag>Gasto del estudio</Tag> : <Tag tone="gold">Por cobrar al cliente</Tag>)}
  {c.billing === 'reserved' && <Tag tone="blue">En cobro</Tag>}
  {c.billing === 'invoiced' && <Tag tone="blue">Cobrado en comprobante</Tag>}
</>;

/** Registrar un pago del cliente contra el honorario (con o sin cuota). */
export function ReceiptDialog({open, onClose, onDone, agreementId, version, currency, installment, title}: {
  open: boolean; onClose: () => void; onDone: () => void; agreementId: string; version: number; currency: string; installment?: InstallmentStatusView; title?: string;
}) {
  const toast = useToast();
  return <FormDialog title={title ?? 'Registrar pago del cliente'} open={open} onClose={onClose} submitLabel="Registrar pago" onSubmit={async f => {
    await api.post(`/fee-agreements/${agreementId}/receipts`, {installmentId: installment?.id, amount: money(f, 'amount', 'Importe'), currency, date: text(f, 'date'), reference: text(f, 'reference') || invalid('Indica el medio o la referencia del pago.'), version});
    toast('Pago registrado'); onDone();
  }}>
    {installment && <p>{installmentKind[installment.kind] ?? installment.kind}{installment.notes ? ' · ' + installment.notes : ''} · saldo {fmtMoney(installment.balance, currency)}</p>}
    <div className="form-grid">
      <Field label={`Importe (${currency === 'USD' ? 'US$' : 'S/'})`} name="amount" required inputMode="decimal" defaultValue={installment?.balance} />
      <Field label="Fecha del pago" name="date" type="date" required defaultValue={today()} />
    </div>
    <Field label="Medio o referencia" name="reference" required maxLength={200} hint="Por ejemplo: Transferencia BCP 123456, Yape, efectivo con recibo 0012" />
  </FormDialog>;
}

// ---------- Pestaña del expediente ----------
export function FinanceTab({caseId, projectId}: { caseId: string; projectId: string }) {
  const {me, staffName} = useSession();
  const toast = useToast();
  const direction = isDirection(me?.user.role);
  const data = useLoad(async s => {
    try {
      const [finance, costs] = await Promise.all([api.get<CaseFinanceView>(`/cases/${caseId}/finance`, s), all<CostView>(`/cases/${caseId}/costs`, 10, s)]);
      return {finance, costs, allowed: true as const};
    } catch (e) { if (e instanceof ApiError && e.status === 403) return {allowed: false as const}; throw e; }
  }, [caseId]);
  type D = '' | 'agreement' | 'installment' | 'cost' | 'bill' | {receipt?: InstallmentStatusView | 'free'} | {reverse: ReceiptStatusView} | {reject: CostView}
    | {confirm: BillingStatus} | {release: BillingStatus} | {payment: BillingStatus} | {reversePayment: {b: BillingStatus; id: string}};
  const [dialog, setDialog] = useState<D>('');
  const [selected, setSelected] = useState<string[]>([]);
  const close = () => setDialog('');
  const done = () => { setSelected([]); data.reload(); };
  const fail = (e: unknown) => toast((e as Error).message);
  const d = typeof dialog === 'object' ? dialog : undefined;

  const costForm = <FormDialog title="Registrar gasto" open={dialog === 'cost'} onClose={close} submitLabel="Registrar gasto" onSubmit={async f => {
    const c = await api.post<CostView>(`/cases/${caseId}/costs`, {description: text(f, 'description') || invalid('Describe el gasto.'), category: text(f, 'category'), date: text(f, 'date'), currency: text(f, 'currency'),
      quantity: '1', unitPrice: money(f, 'amount', 'Importe'), reimbursable: f.get('reimbursable') === 'on'});
    toast(c.approval === 'approved' ? 'Gasto registrado' : 'Gasto registrado: gerencia lo aprobará'); data.reload();
  }}>
    <Field label="Descripción" name="description" required maxLength={200} hint="Por ejemplo: Tasa por ofrecimiento de pruebas, copias certificadas" />
    <div className="form-grid three">
      <Select label="Tipo" name="category" defaultValue="court_fees">{Object.entries(costCategory).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      <Field label="Fecha" name="date" type="date" required defaultValue={today()} />
      <Select label="Moneda" name="currency" defaultValue="PEN">{currencies.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
    </div>
    <Field label="Importe" name="amount" required inputMode="decimal" />
    <label className="check"><input type="checkbox" name="reimbursable" defaultChecked />Se cobra al cliente</label>
    {!direction && <Note>Gerencia revisa y aprueba los gastos que registra el equipo.</Note>}
  </FormDialog>;

  return <Async state={data} loadingText="Cargando honorarios y gastos…">{r => {
    if (!r.allowed) return <>
      <Card title="Honorarios y gastos" action={<Button onClick={() => setDialog('cost')}>Registrar gasto</Button>}>
        <Note>Los importes del expediente los ve gerencia o quien tenga acceso económico al proyecto. Tú puedes registrar los gastos que hagas (tasas, copias, movilidad); gerencia los aprueba.</Note>
      </Card>{costForm}</>;
    const {finance: fin, costs} = r, a = fin.agreement, t = fin.totals;
    const billable = costs.filter(c => c.approval === 'approved' && c.billing === 'pending' && c.reimbursable !== false && !c.originalCostId);
    const sel = billable.filter(c => selected.includes(c.id)), selCurrency = sel[0]?.currency;
    return <>
      <Card title="Honorario pactado" action={a ? <Button secondary onClick={() => setDialog('installment')}>Agregar cuota</Button> : <Button onClick={() => setDialog('agreement')}>Pactar honorario</Button>}>
        {a ? <>
          <p className="fee-terms">{a.fixedAmount && <>Monto fijo <b>{fmtMoney(a.fixedAmount, a.currency)}</b></>}{a.fixedAmount && a.successPercentage && ' · '}
            {a.successPercentage && <>Éxito <b>{Number(a.successPercentage)} %</b>{a.successCondition ? ` si ${a.successCondition}` : ''}</>}{!a.fixedAmount && !a.successPercentage && 'Honorario por cuotas'}</p>
          {t && <div className="money-tiles">
            <div><small>Programado</small><b>{fmtMoney(t.scheduled, t.currency)}</b></div>
            <div><small>Cobrado</small><b>{fmtMoney(t.received, t.currency)}</b></div>
            <div className={Number(t.balance) > 0 ? 'warn' : ''}><small>Saldo</small><b>{fmtMoney(t.balance, t.currency)}</b></div>
            <div className={Number(t.overdue) > 0 ? 'late' : ''}><small>Vencido</small><b>{fmtMoney(t.overdue, t.currency)}</b></div>
          </div>}
          {fin.installments?.length ? fin.installments.map(i => <div className="list-item" key={i.id}>
            <div className="grow"><b>{installmentKind[i.kind] ?? i.kind}{i.notes ? ' · ' + i.notes : ''}</b>
              <div className="tags">{installmentTag(i)}</div>
              <small>{i.dueOn ? 'Vence ' + fmtDay(i.dueOn) + ' · ' : ''}{fmtMoney(i.amount, a.currency)}{Number(i.paid) ? ` · pagado ${fmtMoney(i.paid, a.currency)}` : ''}{i.status !== 'paid' && i.status !== 'cancelled' && Number(i.paid) ? ` · saldo ${fmtMoney(i.balance, a.currency)}` : ''}</small></div>
            {Number(i.balance) > 0 && i.status !== 'cancelled' && <Button label={'Registrar pago de ' + (installmentKind[i.kind] ?? i.kind)} onClick={() => setDialog({receipt: i})}>Registrar pago</Button>}
          </div>) : <Note>Agrega las cuotas pactadas (anticipo, cuotas, hitos o bono de éxito) para controlar lo que falta cobrar.</Note>}
        </> : <Empty title="Sin honorario pactado">Registra lo acordado con el cliente: monto fijo, porcentaje de éxito o ambos. Después agregas las cuotas.</Empty>}
      </Card>

      {a && <Card title="Pagos recibidos" action={<Button secondary onClick={() => setDialog({receipt: 'free'})}>Pago sin cuota</Button>}>
        {fin.receipts?.length ? fin.receipts.map(p => <div className="list-item" key={p.id}>
          <div className="grow"><b className={Number(p.amount) < 0 ? 'negative' : ''}>{fmtMoney(p.amount, p.currency)}</b>
            <div className="tags">{p.reversed && <Tag>Revertido</Tag>}{p.reversesId && <Tag tone="red">Reversión</Tag>}</div>
            <small>{fmtDay(p.date)} · {p.reference} · {staffName(p.registeredBy)}</small></div>
          {!p.reversed && !p.reversesId && <Button secondary label={'Revertir pago ' + p.reference} onClick={() => setDialog({reverse: p})}>Revertir</Button>}
        </div>) : <Note>Aún no hay pagos registrados.</Note>}
        <Note>Un pago no se borra: si hubo un error se revierte y queda el registro de ambos.</Note>
      </Card>}

      <Card title="Gastos del expediente" action={<Button onClick={() => setDialog('cost')}>Registrar gasto</Button>}>
        {fin.costs.map(c => <p className="cost-summary" key={c.currency}>
          {Number(c.toApprove) > 0 && <span>Por aprobar: <b>{fmtMoney(c.toApprove, c.currency)}</b></span>}
          <span>Por cobrar: <b>{fmtMoney(c.toBill, c.currency)}</b></span>
          {Number(c.inBilling) > 0 && <span>En cobro: <b>{fmtMoney(c.inBilling, c.currency)}</b></span>}
          <span>Cobrado: <b>{fmtMoney(c.billed, c.currency)}</b></span></p>)}
        {costs.length ? costs.map(c => {
          const can = billable.includes(c);
          return <div className="list-item cost-item" key={c.id}>
            {direction && <input type="checkbox" className="cost-check" aria-label={'Incluir en el cobro ' + c.description} disabled={!can || (!!selCurrency && selCurrency !== c.currency)}
              checked={selected.includes(c.id)} onChange={e => setSelected(s => e.target.checked ? [...s, c.id] : s.filter(x => x !== c.id))} />}
            <div className="grow"><b>{c.description}</b><div className="tags">{costTags(c)}</div>
              <small>{fmtMoney(c.amount, c.currency)} · {costCategory[c.category ?? ''] ?? 'Gasto'}{c.date ? ' · ' + fmtDay(c.date) : ''} · {staffName(c.registeredBy)}</small></div>
            {direction && c.approval === 'registered' && <div className="actions">
              <Button label={'Aprobar ' + c.description} onClick={() => api.post(`/costs/${c.id}/approvals`, {decision: 'approve', reason: 'Aprobado por gerencia', version: c.version}).then(() => { toast('Gasto aprobado'); done(); }, fail)}>Aprobar</Button>
              <Button secondary label={'Rechazar ' + c.description} onClick={() => setDialog({reject: c})}>Rechazar</Button>
            </div>}
          </div>;
        }) : <Note>Sin gastos registrados.</Note>}
        {direction && billable.length > 0 && <div className="bill-bar">
          <span>{sel.length ? `${sel.length} gasto(s) · ${fmtMoney(sel.reduce((s, c) => s + Number(c.amount), 0), selCurrency)}` : 'Marca los gastos que vas a cobrar al cliente'}</span>
          <Button disabled={!sel.length} onClick={() => setDialog('bill')}>Preparar cobro</Button>
        </div>}
      </Card>

      {fin.billing.length > 0 && <Card title="Cobros de gastos">
        {fin.billing.map(b => <div className="list-item" key={b.id}>
          <div className="grow"><b>{b.invoice ? `${b.invoice.documentType} ${b.invoice.externalReference}` : 'Borrador de cobro'} · {fmtMoney(b.total, b.currency)}</b>
            <div className="tags">{!b.invoice ? <Tag tone="gold">Falta el comprobante</Tag> : Number(b.invoice.balance) <= 0 ? <Tag tone="blue">Pagado</Tag> : b.invoice.overdue ? <Tag tone="red">Vencido</Tag> : <Tag tone="gold">Por cobrar</Tag>}</div>
            <small>{b.lineCount} gasto(s){b.invoice ? ` · emitido ${fmtDay(b.invoice.issuedOn)} · vence ${fmtDay(b.invoice.dueOn)} · pagado ${fmtMoney(b.invoice.paid, b.currency)} · saldo ${fmtMoney(b.invoice.balance, b.currency)}` : ''}</small>
            {b.invoice?.payments.map(p => <small key={p.id}>{fmtDay(p.date)} · {fmtMoney(p.amount, p.currency)} · {p.reference}{p.reversed ? ' (revertido)' : ''}
              {!p.reversed && !p.reversesId && <> · <button className="link-button" onClick={() => setDialog({reversePayment: {b, id: p.id}})}>Revertir</button></>}</small>)}</div>
          <div className="actions">
            {!b.invoice && <><Button onClick={() => setDialog({confirm: b})}>Registrar comprobante</Button><Button secondary onClick={() => setDialog({release: b})}>Descartar</Button></>}
            {b.invoice && Number(b.invoice.balance) > 0 && <Button onClick={() => setDialog({payment: b})}>Registrar abono</Button>}
          </div>
        </div>)}
        <Note>El comprobante (factura, boleta o recibo) lo emites en tu sistema de facturación; aquí registras su número para controlar el cobro.</Note>
      </Card>}

      {costForm}
      <FormDialog title="Pactar honorario" open={dialog === 'agreement'} onClose={close} submitLabel="Guardar honorario" onSubmit={async f => {
        const fixedAmount = optionalMoney(f, 'fixed', 'Monto fijo'), pct = text(f, 'pct').replace(',', '.');
        if (pct && !/^\d+(\.\d{1,4})?$/.test(pct)) invalid('Porcentaje no válido.');
        if (!fixedAmount && !pct) invalid('Indica un monto fijo, un porcentaje de éxito o ambos.');
        await api.post(`/cases/${caseId}/fee-agreement`, {currency: text(f, 'currency'), fixedAmount, successPercentage: pct || undefined, successCondition: text(f, 'cond') || undefined});
        toast('Honorario pactado'); done();
      }}>
        <div className="form-grid">
          <Select label="Moneda" name="currency" defaultValue="PEN">{currencies.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Field label="Monto fijo (opcional)" name="fixed" inputMode="decimal" />
          <Field label="Porcentaje de éxito (opcional)" name="pct" inputMode="decimal" hint="Por ejemplo: 10" />
          <Field label="Condición de éxito (opcional)" name="cond" maxLength={200} hint="Por ejemplo: sentencia favorable firme" />
        </div>
        <Note>El sistema no calcula honorarios: registras lo pactado y luego las cuotas con sus importes.</Note>
      </FormDialog>
      {a && <FormDialog title="Agregar cuota" open={dialog === 'installment'} onClose={close} submitLabel="Agregar cuota" onSubmit={async f => {
        await api.post(`/fee-agreements/${a.id}/installments`, {kind: text(f, 'kind'), amount: money(f, 'amount', 'Importe'), dueOn: text(f, 'dueOn') || undefined, notes: text(f, 'notes') || undefined});
        toast('Cuota agregada'); done();
      }}>
        <div className="form-grid">
          <Select label="Tipo" name="kind" defaultValue="cuota">{Object.entries(installmentKind).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Field label={`Importe (${a.currency === 'USD' ? 'US$' : 'S/'})`} name="amount" required inputMode="decimal" />
          <Field label="Vence el (opcional)" name="dueOn" type="date" />
          <Field label="Detalle (opcional)" name="notes" maxLength={200} hint="Por ejemplo: 2.ª cuota, al admitirse la demanda" />
        </div>
      </FormDialog>}
      {a && d && 'receipt' in d && <ReceiptDialog open onClose={close} onDone={done} agreementId={a.id} version={a.version} currency={a.currency} installment={d.receipt === 'free' ? undefined : d.receipt} />}
      <FormDialog title="Revertir pago" open={!!d && 'reverse' in d} onClose={close} submitLabel="Revertir pago" onSubmit={async f => {
        await api.post(`/receipts/${(d as {reverse: ReceiptStatusView}).reverse.id}/reversals`, {reason: text(f, 'reason'), version: a!.version}); toast('Pago revertido'); done();
      }}><Reason label="Motivo de la reversión" /></FormDialog>
      <FormDialog title="Rechazar gasto" open={!!d && 'reject' in d} onClose={close} submitLabel="Rechazar gasto" onSubmit={async f => {
        const c = (d as {reject: CostView}).reject;
        await api.post(`/costs/${c.id}/approvals`, {decision: 'reject', reason: text(f, 'reason'), version: c.version}); toast('Gasto rechazado'); done();
      }}><Reason label="Motivo del rechazo" /></FormDialog>
      <FormDialog title="Preparar cobro de gastos" open={dialog === 'bill'} onClose={close} submitLabel="Preparar cobro" onSubmit={async () => {
        await api.post(`/projects/${projectId}/billing-drafts`, {costIds: sel.map(c => c.id), currency: selCurrency}); toast('Cobro preparado: registra el comprobante cuando lo emitas'); done();
      }}>
        {sel.map(c => <p key={c.id}>{c.description} · {fmtMoney(c.amount, c.currency)}</p>)}
        <p><b>Total {fmtMoney(sel.reduce((s, c) => s + Number(c.amount), 0), selCurrency)}</b></p>
        <Note>Los gastos quedan reservados para este cobro hasta que registres el comprobante o lo descartes.</Note>
      </FormDialog>
      <FormDialog title="Registrar comprobante" open={!!d && 'confirm' in d} onClose={close} submitLabel="Registrar comprobante" onSubmit={async f => {
        const b = (d as {confirm: BillingStatus}).confirm;
        await api.post(`/billing-drafts/${b.id}/confirm`, {documentType: text(f, 'type'), externalReference: text(f, 'ref') || invalid('Indica el número del comprobante.'), issuedOn: text(f, 'issued'), dueOn: text(f, 'due'), version: b.version});
        toast('Comprobante registrado'); done();
      }}>
        <div className="form-grid">
          <Select label="Comprobante" name="type" defaultValue="Factura">{documentTypes.map(t => <option key={t}>{t}</option>)}</Select>
          <Field label="Número" name="ref" required maxLength={60} hint="Por ejemplo: F001-000123" />
          <Field label="Emitido el" name="issued" type="date" required defaultValue={today()} />
          <Field label="Vence el" name="due" type="date" required defaultValue={addDays(today(), 15)} />
        </div>
      </FormDialog>
      <FormDialog title="Descartar borrador de cobro" open={!!d && 'release' in d} onClose={close} submitLabel="Descartar" onSubmit={async f => {
        const b = (d as {release: BillingStatus}).release;
        await api.post(`/billing-drafts/${b.id}/cancel`, {reason: text(f, 'reason'), version: b.version}); toast('Borrador descartado: los gastos vuelven a estar por cobrar'); done();
      }}><Reason label="Motivo" /></FormDialog>
      <FormDialog title="Registrar abono" open={!!d && 'payment' in d} onClose={close} submitLabel="Registrar abono" onSubmit={async f => {
        const b = (d as {payment: BillingStatus}).payment;
        await api.post(`/invoices/${b.invoice!.id}/payments`, {amount: money(f, 'amount', 'Importe'), currency: b.currency, date: text(f, 'date'), reference: text(f, 'reference') || invalid('Indica el medio o la referencia.'), version: b.invoice!.version});
        toast('Abono registrado'); done();
      }}>
        {d && 'payment' in d && <div className="form-grid">
          <Field label="Importe" name="amount" required inputMode="decimal" defaultValue={d.payment.invoice?.balance} />
          <Field label="Fecha" name="date" type="date" required defaultValue={today()} />
        </div>}
        <Field label="Medio o referencia" name="reference" required maxLength={200} />
      </FormDialog>
      <FormDialog title="Revertir abono" open={!!d && 'reversePayment' in d} onClose={close} submitLabel="Revertir abono" onSubmit={async f => {
        const {b, id} = (d as {reversePayment: {b: BillingStatus; id: string}}).reversePayment;
        await api.post(`/payments/${id}/reversals`, {reason: text(f, 'reason'), version: b.invoice!.version}); toast('Abono revertido'); done();
      }}><Reason label="Motivo de la reversión" /></FormDialog>
    </>;
  }}</Async>;
}

// ---------- Resumen del estudio ----------
export function FinanceSummaryPage() {
  const data = useLoad(s => api.get<FinanceSummary>('/finance/summary', s), []);
  return <Page eyebrow="FINANZAS" title="Resumen financiero" description="Honorarios por cobrar, pagos del mes y gastos de todo el estudio. Cada moneda se muestra por separado.">
    <Async state={data} loadingText="Cargando resumen…">{s => <>
      {s.currencies.length ? s.currencies.map(c => <div className="money-tiles big" key={c.currency} aria-label={'Resumen en ' + c.currency}>
        <div className={Number(c.receivable) > 0 ? 'warn' : ''}><small>Honorarios por cobrar</small><b>{fmtMoney(c.receivable, c.currency)}</b></div>
        <div className={Number(c.overdue) > 0 ? 'late' : ''}><small>Vencido</small><b>{fmtMoney(c.overdue, c.currency)}</b></div>
        <div><small>Cobrado este mes</small><b>{fmtMoney(c.collectedMonth, c.currency)}</b></div>
        <div><small>Gastos por cobrar</small><b>{fmtMoney(c.costsToBill, c.currency)}</b></div>
        <div><small>Comprobantes con saldo</small><b>{fmtMoney(c.invoicedOutstanding, c.currency)}</b></div>
      </div>) : <Card><Empty title="Aún no hay movimientos">Pacta el honorario en cada expediente (pestaña «Honorarios y gastos») para ver aquí lo que falta cobrar.</Empty></Card>}
      {s.costsToApprove > 0 && <Note><Link to="/cobranza">{s.costsToApprove} gasto(s) del equipo esperan tu aprobación →</Link></Note>}
      {s.cases.length > 0 && <Card title="Expedientes con saldo">
        <div className="table-scroll"><table className="project-table">
          <thead><tr><th>Expediente</th><th>Cliente</th><th className="num">Programado</th><th className="num">Cobrado</th><th className="num">Saldo</th><th className="num">Vencido</th><th>Próxima cuota</th></tr></thead>
          <tbody>{s.cases.map(c => <tr key={c.caseId}>
            <td><div className="row-actions"><Link to={`/expedientes/${c.caseId}?tab=finanzas`}>{c.caseCode} · {c.caseTitle}</Link><QuickButton caseId={c.caseId} ids={s.cases.map(x => x.caseId)} tab="finanzas" label={c.caseTitle} /></div></td><td>{c.clientName}</td>
            <td className="num">{fmtMoney(c.scheduled, c.currency)}</td><td className="num">{fmtMoney(c.received, c.currency)}</td>
            <td className="num"><b>{fmtMoney(c.balance, c.currency)}</b></td><td className={'num' + (Number(c.overdue) > 0 ? ' late-text' : '')}>{Number(c.overdue) > 0 ? fmtMoney(c.overdue, c.currency) : '—'}</td>
            <td>{c.nextDueOn ? fmtDay(c.nextDueOn) : '—'}</td></tr>)}</tbody>
        </table></div>
      </Card>}
    </>}</Async>
  </Page>;
}

// ---------- Cobranza ----------
export function CollectionsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const overdue = params.get('vencidas') === '1';
  const data = useLoad(async s => ({
    items: await all<ReceivableView>('/finance/receivables' + qs({overdue: overdue ? 'true' : undefined}), 10, s),
    costs: await all<CostView>('/finance/costs-to-approve', 5, s),
  }), [overdue]);
  const [paying, setPaying] = useState<ReceivableView | null>(null);
  const [rejecting, setRejecting] = useState<CostView | null>(null);
  return <Page eyebrow="FINANZAS" title="Cobranza" description="Cuotas con saldo de todo el estudio y gastos del equipo por aprobar.">
    <section className="agenda-controls" aria-label="Filtrar cuotas">
      <div className="segmented" role="group" aria-label="Cuotas">
        <button className={!overdue ? 'active' : ''} aria-pressed={!overdue} onClick={() => setParams({}, {replace: true})}>Todas con saldo</button>
        <button className={overdue ? 'active' : ''} aria-pressed={overdue} onClick={() => setParams({vencidas: '1'}, {replace: true})}>Solo vencidas</button>
      </div>
    </section>
    <Async state={data} loadingText="Cargando cobranza…">{({items, costs}) => <>
      <Card title="Cuotas por cobrar">
        {items.length ? items.map(i => <div className="list-item" key={i.id}>
          <div className="grow"><b>{installmentKind[i.kind] ?? i.kind}{i.notes ? ' · ' + i.notes : ''} · {fmtMoney(i.balance, i.currency)}</b>
            <div className="tags">{installmentTag(i)}</div>
            <small><Link to={`/expedientes/${i.caseId}?tab=finanzas`}>{i.caseCode} · {i.caseTitle}</Link>{i.clientName ? ' · ' + i.clientName : ''}{i.dueOn ? ' · vence ' + fmtDay(i.dueOn) : ''}</small></div>
          <QuickButton caseId={i.caseId} ids={items.map(x => x.caseId)} tab="finanzas" label={i.caseTitle} />
          <Button label={`Registrar pago ${i.caseCode}`} onClick={() => setPaying(i)}>Registrar pago</Button>
        </div>) : <Empty title={overdue ? 'Sin cuotas vencidas' : 'Sin cuotas por cobrar'}>{overdue ? 'Todo lo vencido está pagado.' : 'Las cuotas pactadas en los expedientes aparecen aquí hasta que se pagan.'}</Empty>}
      </Card>
      <Card title="Gastos por aprobar">
        {costs.length ? costs.map(c => <div className="list-item" key={c.id}>
          <div className="grow"><b>{c.description} · {fmtMoney(c.amount, c.currency)}</b>
            <small><Link to={`/expedientes/${c.caseId}?tab=finanzas`}>{c.caseCode} · {c.caseTitle}</Link>{c.date ? ' · ' + fmtDay(c.date) : ''}</small></div>
          <div className="actions">
            <Button label={'Aprobar ' + c.description} onClick={() => api.post(`/costs/${c.id}/approvals`, {decision: 'approve', reason: 'Aprobado por gerencia', version: c.version}).then(() => { toast('Gasto aprobado'); data.reload(); }, e => toast((e as Error).message))}>Aprobar</Button>
            <Button secondary label={'Rechazar ' + c.description} onClick={() => setRejecting(c)}>Rechazar</Button>
          </div>
        </div>) : <Note>No hay gastos pendientes de aprobación.</Note>}
      </Card>
    </>}</Async>
    {paying && <ReceiptDialog open onClose={() => setPaying(null)} onDone={data.reload} agreementId={paying.feeAgreementId} version={paying.agreementVersion} currency={paying.currency} installment={paying}
      title={`Registrar pago · ${paying.caseCode}`} />}
    <FormDialog title="Rechazar gasto" open={!!rejecting} onClose={() => setRejecting(null)} submitLabel="Rechazar gasto" onSubmit={async f => {
      await api.post(`/costs/${rejecting!.id}/approvals`, {decision: 'reject', reason: text(f, 'reason'), version: rejecting!.version}); toast('Gasto rechazado'); data.reload();
    }}><Reason label="Motivo del rechazo" /></FormDialog>
  </Page>;
}
