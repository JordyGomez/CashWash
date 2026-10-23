'use client';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  can,
  minorAmount,
  moduleEnabled,
  money,
  stateNames,
  useResource,
} from '../lib/client';
import type {
  BillingAccount,
  BillingOrder,
  CashMovement,
  CashRegister,
  CashReport,
  CashSession,
  Page,
  Receipt,
  Session,
  Tender,
} from '../lib/types';
import { Dialog, Empty, Field, Icon, Loading, Notice, SectionHeading } from './ui';

const methodNames: Record<string, string> = {
  CASH: 'Efectivo',
  TRANSFER: 'Transferencia',
  INDEPENDENT_CARD: 'Tarjeta independiente',
};
const kindNames: Record<string, string> = {
  PAYMENT: 'Cobro',
  REFUND: 'Reembolso',
  CASH_IN: 'Entrada de efectivo',
  CASH_OUT: 'Salida de efectivo',
};
const time = (value: string) =>
  new Date(value).toLocaleString('es-DO', {
    timeZone: 'America/Santo_Domingo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
const shortId = (id: string) => '#' + id.slice(0, 8).toUpperCase();
const amount = (value: FormDataEntryValue | null) => minorAmount(value, 2000000000);
const editableSession = (s: CashSession, context: Session) =>
  s.state === 'OPEN' && (s.opened_by === context.user.id || can(context, 'cash.manage'));
function useCommand() {
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function execute<T>(path: string, body: unknown): Promise<T | undefined> {
    const signature = path + JSON.stringify(body);
    if (intent.current?.signature !== signature)
      intent.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      return await api<T>(path, { method: 'POST', body, key: intent.current.key });
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, execute };
}
function Paging({
  hasMore,
  next,
  back,
  first,
}: {
  hasMore: boolean;
  next: () => void;
  back: () => void;
  first: boolean;
}) {
  return (
    <div className="pagination">
      <button className="text-button" disabled={first} onClick={back}>
        Volver al inicio
      </button>
      <button className="button secondary small" disabled={!hasMore} onClick={next}>
        Siguiente página
      </button>
    </div>
  );
}
type Modal =
  | { type: 'register' | 'open' | 'adjust' | 'close' | 'session'; id?: string }
  | { type: 'checkout' | 'receipt'; id: string }
  | null;
export function Cash({ session, branchId }: { session: Session; branchId: string }) {
  const registers = useResource<CashRegister[]>(
    branchId ? '/cash/registers?branchId=' + branchId : null,
  );
  const [selected, setSelected] = useState(''),
    [tab, setTab] = useState('orders'),
    [modal, setModal] = useState<Modal>(null);
  const register = registers.data?.find((r) => r.id === selected) ?? registers.data?.[0];
  const drawer = useResource<CashSession>(
    register?.open_session_id ? '/cash/sessions/' + register.open_session_id : null,
    15000,
  );
  const enabled = moduleEnabled(session, 'billing') && !session.license.readOnly;
  const ownDrawer =
    drawer.data &&
    register?.open_session_id === drawer.data.id &&
    editableSession(drawer.data, session)
      ? drawer.data
      : undefined;
  function refresh() {
    registers.refresh();
    drawer.refresh();
  }
  function collected(id: string) {
    refresh();
    setModal({ type: 'receipt', id });
  }
  const writable = Boolean(enabled && ownDrawer);
  return (
    <>
      <SectionHeading
        eyebrow="CADA COBRO, CON SU REGISTRO"
        title="Caja y cobros"
        description="Registra pagos manuales y concilia el efectivo de cada turno."
        action={
          <button className="button secondary" onClick={refresh}>
            <Icon name="refresh" size={17} />
            Actualizar caja
          </button>
        }
      />
      <Notice>{registers.error || drawer.error}</Notice>
      {!moduleEnabled(session, 'billing') && (
        <Notice kind="info">
          Cobros está desactivado. El historial sigue disponible. El propietario puede habilitarlo
          en Configuración si está incluido en la licencia.
        </Notice>
      )}
      <section className="surface cash-control">
        <div className="cash-register-picker">
          <Field label="Caja de trabajo">
            <select value={register?.id ?? ''} onChange={(e) => setSelected(e.target.value)}>
              {registers.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
              {!registers.data?.length && <option value="">Sin cajas configuradas</option>}
            </select>
          </Field>
          {can(session, 'cash.manage') && (
            <button
              className="text-button"
              disabled={!enabled || !branchId}
              onClick={() => setModal({ type: 'register' })}
            >
              Crear caja
            </button>
          )}
        </div>
        {drawer.loading && !drawer.data ? (
          <Loading />
        ) : register?.open_session_id && drawer.data?.id === register.open_session_id ? (
          <>
            <div className="cash-kpis">
              <div>
                <span>Fondo inicial</span>
                <strong>{money(drawer.data.opening_minor)}</strong>
              </div>
              <div>
                <span>Efectivo esperado</span>
                <strong data-testid="cash-expected">{money(drawer.data.expected_minor)}</strong>
              </div>
              <div>
                <span>Turno abierto</span>
                <strong className="cash-date">{time(drawer.data.opened_at)}</strong>
                <small>
                  {ownDrawer ? 'Turno disponible para operar' : 'Abierto por otra persona'}
                </small>
              </div>
            </div>
            <div className="cash-actions">
              <button
                className="button secondary small"
                onClick={() => setModal({ type: 'session', id: drawer.data!.id })}
              >
                Ver movimientos
              </button>
              {can(session, 'cash.adjust') && (
                <button
                  className="button secondary small"
                  disabled={!writable}
                  onClick={() => setModal({ type: 'adjust' })}
                >
                  Entrada o salida
                </button>
              )}
              {can(session, 'cash.close') && (
                <button
                  className="button secondary small"
                  disabled={!writable}
                  onClick={() => setModal({ type: 'close' })}
                >
                  Cerrar turno
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="cash-open-prompt">
            <div>
              <h2>
                {register ? 'Esta caja no tiene un turno abierto' : 'Configura tu primera caja'}
              </h2>
              <p className="help">
                Cada cobro se vincula a un turno y a la persona que lo registra.
              </p>
            </div>
            {register && can(session, 'cash.open') && (
              <button
                className="button primary"
                disabled={!enabled}
                onClick={() => setModal({ type: 'open' })}
              >
                Abrir turno
              </button>
            )}
          </div>
        )}
      </section>
      <div className="segmented cash-tabs" aria-label="Secciones de caja">
        {[
          ['orders', 'Cobrar órdenes'],
          ['receipts', 'Recibos'],
          ['sessions', 'Historial de turnos'],
          ...(can(session, 'billing.reports') ? [['reports', 'Reportes']] : []),
        ].map(([key, label]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key!)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'orders' && (
        <Orders
          key={String(modal?.type)}
          branchId={branchId}
          canCollect={can(session, 'billing.collect')}
          onSelect={(id) => setModal({ type: 'checkout', id })}
        />
      )}
      {tab === 'receipts' && (
        <Receipts
          key={String(modal?.type)}
          branchId={branchId}
          onSelect={(id) => setModal({ type: 'receipt', id })}
        />
      )}
      {tab === 'sessions' && (
        <Sessions
          key={String(modal?.type)}
          branchId={branchId}
          onSelect={(id) => setModal({ type: 'session', id })}
        />
      )}
      {tab === 'reports' && <Reports branchId={branchId} />}
      {modal?.type === 'register' && (
        <Dialog title="Crear caja" onClose={() => setModal(null)}>
          <CommandForm
            submit={async (d, cmd) => {
              const result = await cmd.execute<CashRegister>('/cash/registers', {
                branchId,
                name: d.get('name'),
              });
              if (result) {
                setSelected(result.id);
                refresh();
                setModal(null);
              }
            }}
            button="Guardar caja"
          >
            <Field label="Nombre de la caja">
              <input name="name" maxLength={120} required placeholder="Ej. Caja principal" />
            </Field>
          </CommandForm>
        </Dialog>
      )}
      {modal?.type === 'open' && register && (
        <Dialog title="Abrir turno de caja" onClose={() => setModal(null)}>
          <p className="help">
            Cuenta el efectivo disponible antes de comenzar en {register.name}.
          </p>
          <CommandForm
            submit={async (d, cmd) => {
              const result = await cmd.execute('/cash/sessions', {
                registerId: register.id,
                openingMinor: amount(d.get('opening')),
              });
              if (result) {
                refresh();
                setModal(null);
              }
            }}
            button="Confirmar apertura"
          >
            <Field label="Fondo inicial en RD$">
              <input name="opening" inputMode="decimal" defaultValue="0.00" required />
            </Field>
          </CommandForm>
        </Dialog>
      )}
      {modal?.type === 'adjust' && ownDrawer && (
        <Dialog title="Entrada o salida de efectivo" onClose={() => setModal(null)}>
          <p className="help">
            Una salida registra dinero retirado físicamente. No modifica cobros anteriores.
          </p>
          <CommandForm
            submit={async (d, cmd) => {
              const result = await cmd.execute('/cash/sessions/' + ownDrawer.id + '/movements', {
                kind: d.get('kind'),
                amountMinor: amount(d.get('amount')),
                reason: d.get('reason'),
              });
              if (result) {
                refresh();
                setModal(null);
              }
            }}
            button="Registrar movimiento"
          >
            <Field label="Tipo de movimiento">
              <select name="kind">
                <option value="CASH_OUT">Salida o gasto menor</option>
                <option value="CASH_IN">Entrada adicional</option>
              </select>
            </Field>
            <Field label="Importe en RD$">
              <input name="amount" inputMode="decimal" required />
            </Field>
            <Field label="Motivo del movimiento">
              <textarea name="reason" minLength={5} maxLength={500} required />
            </Field>
          </CommandForm>
        </Dialog>
      )}
      {modal?.type === 'close' && ownDrawer && (
        <Dialog title="Cerrar turno y arqueo" onClose={() => setModal(null)}>
          <CloseSession
            drawer={ownDrawer}
            onClosed={() => {
              refresh();
              setModal({ type: 'session', id: ownDrawer.id });
            }}
          />
        </Dialog>
      )}
      {modal?.type === 'session' && modal.id && (
        <Dialog title="Detalle del turno" onClose={() => setModal(null)}>
          <SessionDetail id={modal.id} />
        </Dialog>
      )}
      {modal?.type === 'checkout' && (
        <Dialog title="Cobrar orden" onClose={() => setModal(null)}>
          <Checkout
            id={modal.id}
            drawer={ownDrawer}
            context={session}
            writable={writable}
            onReceipt={collected}
          />
        </Dialog>
      )}
      {modal?.type === 'receipt' && (
        <Dialog title="Recibo interno" onClose={() => setModal(null)}>
          <ReceiptDetail
            id={modal.id}
            drawer={ownDrawer}
            context={session}
            writable={writable}
            onRefunded={refresh}
          />
        </Dialog>
      )}
    </>
  );
}
function CommandForm({
  children,
  submit,
  button,
}: {
  children: ReactNode;
  submit: (d: FormData, command: ReturnType<typeof useCommand>) => Promise<void>;
  button: string;
}) {
  const cmd = useCommand();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        cmd.setError('');
        try {
          await submit(new FormData(e.currentTarget), cmd);
        } catch (error) {
          cmd.setError((error as Error).message);
        }
      }}
    >
      <Notice>{cmd.error}</Notice>
      <fieldset disabled={cmd.busy}>
        {children}
        <button className="button primary" disabled={cmd.busy}>
          {cmd.busy ? 'Guardando…' : button}
        </button>
      </fieldset>
    </form>
  );
}
function Orders({
  branchId,
  onSelect,
  canCollect,
}: {
  branchId: string;
  onSelect: (id: string) => void;
  canCollect: boolean;
}) {
  const [after, setAfter] = useState(''),
    [scope, setScope] = useState('PENDING'),
    [search, setSearch] = useState('');
  const data = useResource<Page<BillingOrder>>(
    branchId
      ? '/billing/orders?branchId=' +
          branchId +
          '&scope=' +
          scope +
          '&search=' +
          encodeURIComponent(search) +
          '&limit=25' +
          (after ? '&after=' + after : '')
      : null,
  );
  return (
    <>
      <div className="list-toolbar">
        <div className="search-input">
          <Icon name="search" size={17} />
          <input
            aria-label="Buscar orden para cobrar"
            placeholder="Placa o número de orden"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setAfter('');
            }}
          />
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            checked={scope === 'ALL'}
            onChange={(e) => {
              setScope(e.target.checked ? 'ALL' : 'PENDING');
              setAfter('');
            }}
          />
          Incluir saldadas y canceladas
        </label>
      </div>
      <Notice>{data.error}</Notice>
      {data.loading && !data.data ? (
        <Loading />
      ) : data.data?.items.length ? (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Orden / vehículo</th>
                  <th>Etapa</th>
                  <th>Importe</th>
                  <th>Registrado neto</th>
                  <th>Saldo</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {data.data.items.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <strong>{o.plate ?? 'Sin placa'}</strong>
                      <small className="table-subtext">{shortId(o.id)}</small>
                    </td>
                    <td>{stateNames[o.state]}</td>
                    <td>{money(o.total_minor)}</td>
                    <td>{money(o.paid_minor)}</td>
                    <td>{money(o.due_minor)}</td>
                    <td>
                      <button
                        className="text-button"
                        onClick={() => onSelect(o.id)}
                        aria-label={'Abrir cuenta ' + (o.plate ?? shortId(o.id))}
                      >
                        {canCollect && o.due_minor > 0 && o.state !== 'CANCELLED'
                          ? 'Cobrar'
                          : 'Ver cuenta'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paging
            first={!after}
            hasMore={data.data.hasMore}
            back={() => setAfter('')}
            next={() => setAfter(data.data!.nextCursor ?? '')}
          />
        </>
      ) : (
        <Empty title="No hay órdenes pendientes">
          Las órdenes recibidas con saldo aparecerán aquí, aunque el vehículo ya haya sido
          entregado.
        </Empty>
      )}
    </>
  );
}
function Checkout({
  id,
  drawer,
  context,
  writable,
  onReceipt,
}: {
  id: string;
  drawer: CashSession | undefined;
  context: Session;
  writable: boolean;
  onReceipt: (id: string) => void;
}) {
  const account = useResource<BillingAccount>('/billing/orders/' + id);
  return (
    <>
      <Notice>{account.error}</Notice>
      {!account.data ? (
        <Loading />
      ) : (
        <>
          <p className="eyebrow">
            ORDEN {shortId(id)} · {stateNames[account.data.order.state]}
          </p>
          <div className="detail-lines">
            {account.data.lines.map((line, index) => (
              <div key={index}>
                <span>{line.name}</span>
                <strong>{money(line.amount_minor)}</strong>
              </div>
            ))}
            <div>
              <span>Importe fijado</span>
              <strong>{money(account.data.totalMinor)}</strong>
            </div>
            <div>
              <span>Pagos netos registrados</span>
              <strong>{money(account.data.paidMinor)}</strong>
            </div>
            <div className="detail-total">
              <span>Saldo pendiente</span>
              <strong>{money(account.data.dueMinor)}</strong>
            </div>
          </div>
          {account.data.receipts.map((r) => (
            <p className="receipt-link" key={r.id}>
              <button className="text-button" onClick={() => onReceipt(r.id)}>
                Recibo {shortId(r.id)} · {money(r.amount_minor)}
              </button>
              <small>{r.refund_id ? 'Reembolsado' : time(r.recorded_at)}</small>
            </p>
          ))}
          {account.data.order.state !== 'CANCELLED' &&
            (account.data.dueMinor > 0 || !account.data.sale) &&
            can(context, 'billing.collect') &&
            (writable && drawer ? (
              <PaymentForm
                key={account.data.sale?.id ?? 'new'}
                account={account.data}
                drawer={drawer}
                context={context}
                onReceipt={onReceipt}
              />
            ) : (
              <Notice kind="info">
                Abre o selecciona un turno propio para registrar este cobro. La licencia y el módulo
                de cobros deben permitir operaciones.
              </Notice>
            ))}
          <p className="help">
            La entrega del vehículo y el registro de pago son independientes. Este proceso no emite
            documentos fiscales.
          </p>
        </>
      )}
    </>
  );
}
function PaymentForm({
  account,
  drawer,
  context,
  onReceipt,
}: {
  account: BillingAccount;
  drawer: CashSession;
  context: Session;
  onReceipt: (id: string) => void;
}) {
  const [parts, setParts] = useState<
    { method: Tender['method']; value: string; reference: string; received: string }[]
  >(
    account.dueMinor > 0
      ? [
          {
            method: 'CASH',
            value: (account.dueMinor / 100).toFixed(2),
            reference: '',
            received: '',
          },
        ]
      : [],
  );
  const cmd = useCommand();
  const canDiscount = !account.sale && can(context, 'billing.discount');
  function update(index: number, changes: Partial<(typeof parts)[number]>) {
    setParts((items) => items.map((item, i) => (i === index ? { ...item, ...changes } : item)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    cmd.setError('');
    try {
      const body = {
        orderId: account.order.id,
        sessionId: drawer.id,
        allowPartial: data.get('partial') === 'on',
        ...(canDiscount
          ? {
              discountMinor: amount(data.get('discount')),
              discountReason: String(data.get('discountReason') ?? ''),
            }
          : {}),
        tenders: parts.map((p) => ({
          method: p.method,
          amountMinor: amount(p.value),
          reference: p.method === 'CASH' ? null : p.reference.trim() || null,
          tenderedMinor: p.method === 'CASH' && p.received.trim() ? amount(p.received) : null,
        })),
      };
      const value = await cmd.execute<Receipt>('/billing/payments', body);
      if (value) onReceipt(value.id);
    } catch (error) {
      cmd.setError((error as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <Notice>{cmd.error}</Notice>
      <fieldset disabled={cmd.busy}>
        {canDiscount && (
          <details className="discount-options">
            <summary>Aplicar descuento autorizado</summary>
            <Field label="Descuento en RD$">
              <input name="discount" inputMode="decimal" defaultValue="0.00" />
            </Field>
            <Field label="Motivo del descuento">
              <input name="discountReason" maxLength={500} />
            </Field>
            <p className="help">
              El descuento queda fijado con el primer recibo. Ajusta los medios de pago al saldo
              resultante.
            </p>
          </details>
        )}
        <h3 className="payment-subtitle">Medios de pago</h3>
        {parts.map((part, index) => (
          <div className="tender-row" key={index}>
            <div className="form-grid">
              <Field label={'Medio de pago ' + (index + 1)}>
                <select
                  value={part.method}
                  onChange={(e) =>
                    update(index, {
                      method: e.target.value as Tender['method'],
                      reference: '',
                      received: '',
                    })
                  }
                >
                  {Object.entries(methodNames)
                    .filter(([key]) => key === part.method || !parts.some((p) => p.method === key))
                    .map(([key, label]) => (
                      <option value={key} key={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={'Importe aplicado ' + (index + 1) + ' en RD$'}>
                <input
                  value={part.value}
                  onChange={(e) => update(index, { value: e.target.value })}
                  inputMode="decimal"
                  required
                />
              </Field>
            </div>
            {part.method === 'CASH' ? (
              <Field
                label={'Efectivo recibido ' + (index + 1) + ' en RD$ (opcional)'}
                help="Si se indica, el recibo mostrará el cambio. Solo el importe aplicado entra a la caja."
              >
                <input
                  value={part.received}
                  onChange={(e) => update(index, { received: e.target.value })}
                  inputMode="decimal"
                />
              </Field>
            ) : (
              <Field
                label={'Referencia del pago ' + (index + 1)}
                help="Registra la operación realizada fuera del sistema. Nunca introduzcas número de tarjeta, PIN ni CVV."
              >
                <input
                  value={part.reference}
                  onChange={(e) => update(index, { reference: e.target.value })}
                  maxLength={120}
                  required
                />
              </Field>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() => setParts((p) => p.filter((_, i) => i !== index))}
            >
              Quitar medio
            </button>
          </div>
        ))}
        {parts.length < 3 && (
          <button
            type="button"
            className="button secondary small"
            onClick={() => {
              const method = (Object.keys(methodNames) as Tender['method'][]).find(
                (m) => !parts.some((p) => p.method === m),
              )!;
              setParts([...parts, { method, value: '', reference: '', received: '' }]);
            }}
          >
            Añadir medio de pago
          </button>
        )}
        {can(context, 'billing.partial') && (
          <label className="check-label partial-option">
            <input name="partial" type="checkbox" />
            Autorizar abono parcial y conservar saldo pendiente
          </label>
        )}
        <Notice kind="info">
          Confirma que recibiste el dinero antes de registrar. Las transferencias y tarjetas
          independientes se registran manualmente; no se verifica ni se envía un cargo al banco.
        </Notice>
        <button className="button primary full" disabled={cmd.busy}>
          {cmd.busy ? 'Registrando…' : 'Registrar pago recibido'}
        </button>
      </fieldset>
    </form>
  );
}
function Receipts({ branchId, onSelect }: { branchId: string; onSelect: (id: string) => void }) {
  const [after, setAfter] = useState('');
  const resource = useResource<
    Page<{
      id: string;
      amount_minor: number;
      actor_name: string;
      recorded_at: string;
      refund_id: string | null;
    }>
  >(
    branchId
      ? '/billing/payments?branchId=' + branchId + '&limit=25' + (after ? '&after=' + after : '')
      : null,
  );
  return (
    <>
      <Notice>{resource.error}</Notice>
      {resource.loading && !resource.data ? (
        <Loading />
      ) : resource.data?.items.length ? (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Recibo</th>
                  <th>Registrado por</th>
                  <th>Fecha</th>
                  <th>Importe</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {resource.data.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button className="text-button" onClick={() => onSelect(r.id)}>
                        {shortId(r.id)}
                      </button>
                    </td>
                    <td>{r.actor_name}</td>
                    <td>{time(r.recorded_at)}</td>
                    <td>{money(r.amount_minor)}</td>
                    <td>{r.refund_id ? 'Reembolsado' : 'Registro manual'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paging
            first={!after}
            hasMore={resource.data.hasMore}
            back={() => setAfter('')}
            next={() => setAfter(resource.data!.nextCursor ?? '')}
          />
        </>
      ) : (
        <Empty title="Aún no hay recibos">
          Los pagos registrados aparecerán aquí con su importe y responsable.
        </Empty>
      )}
    </>
  );
}
function ReceiptDetail({
  id,
  drawer,
  context,
  writable,
  onRefunded,
}: {
  id: string;
  drawer: CashSession | undefined;
  context: Session;
  writable: boolean;
  onRefunded: () => void;
}) {
  const resource = useResource<Receipt>('/billing/payments/' + id),
    [refund, setRefund] = useState(false),
    [success, setSuccess] = useState('');
  if (!resource.data)
    return (
      <>
        <Loading />
        <Notice>{resource.error}</Notice>
      </>
    );
  const r = resource.data,
    s = r.sale.snapshot;
  return (
    <>
      <Notice>{resource.error}</Notice>
      <Notice kind="success">{success}</Notice>
      <article className="receipt-copy">
        <div className="receipt-brand">
          <Icon name="car" size={28} />
          <h2>{s.merchant.name}</h2>
          <p>
            {s.merchant.legal_name}
            {s.merchant.rnc ? ' · RNC ' + s.merchant.rnc : ''}
          </p>
          <p>
            {s.branch.name}
            {s.branch.address ? ' · ' + s.branch.address : ''}
          </p>
        </div>
        <h3>RECIBO INTERNO · NO FISCAL</h3>
        <p className="receipt-id">R-{r.id.toUpperCase()}</p>
        <p>{time(r.recorded_at)}</p>
        <p>Registrado por: {r.actor_name}</p>
        <p>
          Vehículo: {s.vehicle.plate ?? 'Sin placa'} ·{' '}
          {[s.vehicle.make, s.vehicle.model].filter(Boolean).join(' ')}
        </p>
        {s.customer?.name && <p>Cliente: {s.customer.name}</p>}
        <div className="detail-lines">
          {s.lines.map((line, index) => (
            <div key={index}>
              <span>{line.name}</span>
              <strong>{money(line.amount_minor)}</strong>
            </div>
          ))}
          <div>
            <span>Importe original</span>
            <strong>{money(r.sale.subtotal_minor)}</strong>
          </div>
          {r.sale.discount_minor > 0 && (
            <div>
              <span>Descuento autorizado</span>
              <strong>−{money(r.sale.discount_minor)}</strong>
            </div>
          )}
          <div>
            <span>Total de la orden</span>
            <strong>{money(r.sale.total_minor)}</strong>
          </div>
          <div className="detail-total">
            <span>Este pago</span>
            <strong>{money(r.amount_minor)}</strong>
          </div>
        </div>
        {r.tenders.map((part) => (
          <div className="receipt-tender" key={part.method}>
            <p>
              <strong>{methodNames[part.method]}</strong>
              <span>{money(part.amountMinor)}</span>
            </p>
            {part.reference && <small>Referencia: {part.reference}</small>}
            {part.method === 'CASH' && (
              <small>
                Recibido {money(part.tenderedMinor ?? part.amountMinor)} · Cambio{' '}
                {money(part.changeMinor)}
              </small>
            )}
          </div>
        ))}
        {r.refund_id && <p className="receipt-refunded">REEMBOLSADO · {r.refund_id}</p>}
        {r.refund && (
          <div className="detail-note">
            <strong>Reembolso registrado por {r.refund.actorName}</strong>
            <p>
              {time(r.refund.recordedAt)} · {r.refund.reason}
            </p>
            {r.refund.reference && <p>Referencia externa: {r.refund.reference}</p>}
          </div>
        )}
        <p className="receipt-disclaimer">
          Registro manual de dinero recibido. No es factura fiscal, NCF ni e-CF, ni representa
          autorización de un adquirente.
        </p>
        <p className="receipt-credit">CashWash · Desarrollado por LosYordis</p>
      </article>
      <div className="cash-actions">
        <button className="button secondary" onClick={() => window.print()}>
          Imprimir recibo
        </button>
        {can(context, 'billing.refund') && !r.refund_id && r.amount_minor > 0 && (
          <button
            className="button secondary"
            disabled={!writable}
            onClick={() => setRefund((v) => !v)}
          >
            Registrar reembolso
          </button>
        )}
      </div>
      {refund && drawer && (
        <div className="detail-section">
          <h3>Reembolso completo de este recibo</h3>
          <p className="help">
            Devuelve {money(r.amount_minor)} por los mismos medios originales. Este registro no
            envía una devolución a bancos ni terminales; confirma la devolución fuera del sistema.
          </p>
          <CommandForm
            button="Confirmar dinero devuelto"
            submit={async (d, cmd) => {
              const result = await cmd.execute('/billing/payments/' + r.id + '/refund', {
                sessionId: drawer.id,
                reason: d.get('reason'),
                reference: String(d.get('reference') ?? '').trim() || null,
              });
              if (result) {
                setRefund(false);
                setSuccess('Reembolso registrado. El recibo original se conserva.');
                resource.refresh();
                onRefunded();
              }
            }}
          >
            <Field label="Motivo del reembolso">
              <textarea name="reason" required minLength={5} maxLength={500} />
            </Field>
            {r.tenders.some((part) => part.method !== 'CASH') && (
              <Field label="Referencia de devolución externa">
                <input name="reference" required maxLength={120} />
              </Field>
            )}
          </CommandForm>
        </div>
      )}
    </>
  );
}
function CloseSession({
  drawer: currentDrawer,
  onClosed,
}: {
  drawer: CashSession;
  onClosed: () => void;
}) {
  const [drawer] = useState(currentDrawer);
  const [counted, setCounted] = useState('');
  let difference: number | undefined;
  try {
    if (counted.trim()) difference = amount(counted) - drawer.expected_minor;
  } catch {
    /* Se valida al guardar. */
  }
  return (
    <>
      <div className="cash-close-total">
        <span>Efectivo esperado</span>
        <strong>{money(drawer.expected_minor)}</strong>
      </div>
      <CommandForm
        button="Confirmar cierre de turno"
        submit={async (d, cmd) => {
          const result = await cmd.execute('/cash/sessions/' + drawer.id + '/close', {
            version: drawer.version,
            countedMinor: amount(d.get('counted')),
            note: String(d.get('note') ?? ''),
          });
          if (result) onClosed();
        }}
      >
        <Field label="Efectivo contado en RD$">
          <input
            name="counted"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            inputMode="decimal"
            required
          />
        </Field>
        {difference !== undefined && (
          <Notice kind={difference === 0 ? 'success' : 'info'}>
            Diferencia del arqueo: {money(difference)}
          </Notice>
        )}
        <Field label="Motivo de diferencia / observaciones">
          <textarea
            name="note"
            required={difference !== undefined && difference !== 0}
            minLength={difference !== undefined && difference !== 0 ? 5 : 0}
            maxLength={500}
          />
        </Field>
        <p className="help">
          El cierre conserva el importe esperado, el contado y la diferencia. Si hay nuevas
          operaciones mientras cuentas, vuelve a consultar el turno antes de cerrar.
        </p>
      </CommandForm>
    </>
  );
}
function Sessions({ branchId, onSelect }: { branchId: string; onSelect: (id: string) => void }) {
  const [after, setAfter] = useState('');
  const data = useResource<Page<CashSession & { register_name: string }>>(
    branchId
      ? '/cash/sessions?branchId=' + branchId + '&limit=25' + (after ? '&after=' + after : '')
      : null,
  );
  return (
    <>
      <Notice>{data.error}</Notice>
      {data.loading && !data.data ? (
        <Loading />
      ) : data.data?.items.length ? (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Turno</th>
                  <th>Caja</th>
                  <th>Apertura</th>
                  <th>Estado</th>
                  <th>Contado</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {data.data.items.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <button className="text-button" onClick={() => onSelect(s.id)}>
                        {shortId(s.id)}
                      </button>
                    </td>
                    <td>{s.register_name}</td>
                    <td>{time(s.opened_at)}</td>
                    <td>{s.state === 'OPEN' ? 'Abierto' : 'Cerrado'}</td>
                    <td>{s.counted_minor === null ? '—' : money(s.counted_minor)}</td>
                    <td>{s.difference_minor === null ? '—' : money(s.difference_minor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paging
            first={!after}
            hasMore={data.data.hasMore}
            back={() => setAfter('')}
            next={() => setAfter(data.data!.nextCursor ?? '')}
          />
        </>
      ) : (
        <Empty title="Todavía no hay turnos">
          El historial de aperturas y arqueos aparecerá aquí.
        </Empty>
      )}
    </>
  );
}
function SessionDetail({ id }: { id: string }) {
  const data = useResource<CashSession>('/cash/sessions/' + id),
    [after, setAfter] = useState('');
  const movements = useResource<Page<CashMovement>>(
    '/cash/sessions/' + id + '/movements?limit=25' + (after ? '&after=' + after : ''),
  );
  return (
    <>
      <Notice>{data.error || movements.error}</Notice>
      {!data.data ? (
        <Loading />
      ) : (
        <>
          <p className="eyebrow">
            TURNO {shortId(id)} · {data.data.state === 'OPEN' ? 'ABIERTO' : 'CERRADO'}
          </p>
          <dl className="detail-grid">
            <div>
              <dt>Abrió</dt>
              <dd>{data.data.opened_by_name}</dd>
            </div>
            <div>
              <dt>Cerró</dt>
              <dd>{data.data.closed_by_name ?? 'Pendiente'}</dd>
            </div>
            <div>
              <dt>Abierto</dt>
              <dd>{time(data.data.opened_at)}</dd>
            </div>
            <div>
              <dt>Fondo inicial</dt>
              <dd>{money(data.data.opening_minor)}</dd>
            </div>
            <div>
              <dt>Efectivo esperado</dt>
              <dd>{money(data.data.expected_minor)}</dd>
            </div>
            <div>
              <dt>Efectivo contado</dt>
              <dd>
                {data.data.counted_minor === null ? 'Pendiente' : money(data.data.counted_minor)}
              </dd>
            </div>
            <div>
              <dt>Diferencia</dt>
              <dd>
                {data.data.difference_minor === null
                  ? 'Pendiente'
                  : money(data.data.difference_minor)}
              </dd>
            </div>
            <div>
              <dt>Cerrado</dt>
              <dd>{data.data.closed_at ? time(data.data.closed_at) : 'Pendiente'}</dd>
            </div>
          </dl>
          {data.data.closing_note && <div className="detail-note">{data.data.closing_note}</div>}
          {data.data.byMethod.map((row) => (
            <p className="method-summary" key={row.method}>
              <strong>{methodNames[row.method]}</strong>
              <span>
                Cobros {money(row.collectedMinor)} · Reembolsos {money(row.refundedMinor)}
                {row.adjustedMinor !== 0 ? ' · Movimientos ' + money(row.adjustedMinor) : ''}
              </span>
            </p>
          ))}
          <h3 className="payment-subtitle">Movimientos del turno</h3>
          {movements.data?.items.map((m) => (
            <div className="cash-movement" key={m.id}>
              <div>
                <strong>
                  {kindNames[m.kind]} · {methodNames[m.method]}
                </strong>
                <small>
                  {m.actor_name} · {time(m.recorded_at)}
                </small>
                <p>{m.note}</p>
              </div>
              <b>{money(m.amount_minor)}</b>
            </div>
          ))}
          {movements.data && !movements.data.items.length && (
            <p className="help">Sin movimientos registrados.</p>
          )}
          {movements.data && (
            <Paging
              first={!after}
              hasMore={movements.data.hasMore}
              back={() => setAfter('')}
              next={() => setAfter(movements.data!.nextCursor ?? '')}
            />
          )}
        </>
      )}
    </>
  );
}
function Reports({ branchId }: { branchId: string }) {
  const today = new Date().toLocaleDateString('en-CA');
  const [from, setFrom] = useState(today),
    [until, setUntil] = useState(today),
    [query, setQuery] = useState('');
  const data = useResource<CashReport>(
    query ? '/billing/reports?branchId=' + branchId + query : null,
  );
  return (
    <section className="surface">
      <h2>Movimientos por persona y medio de pago</h2>
      <p className="help">
        Período de hasta 31 días, con fechas según la zona horaria del navegador. Son registros
        manuales de caja; las entradas y salidas adicionales se muestran aparte de los cobros.
      </p>
      <form
        className="report-range"
        onSubmit={(e) => {
          e.preventDefault();
          const end = new Date(until + 'T00:00:00');
          end.setDate(end.getDate() + 1);
          setQuery(
            '&from=' +
              encodeURIComponent(new Date(from + 'T00:00:00').toISOString()) +
              '&until=' +
              encodeURIComponent(end.toISOString()),
          );
          data.refresh();
        }}
      >
        <Field label="Desde">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </Field>
        <Field label="Hasta (inclusive)">
          <input
            type="date"
            value={until}
            min={from}
            onChange={(e) => setUntil(e.target.value)}
            required
          />
        </Field>
        <button className="button secondary" disabled={data.loading}>
          Consultar reporte
        </button>
      </form>
      <Notice>{data.error}</Notice>
      {data.loading ? (
        <Loading />
      ) : (
        data.data && (
          <>
            {!data.data.rows.length ? (
              <p className="help">No hay movimientos en este período.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Persona</th>
                      <th>Medio</th>
                      <th>Movimiento</th>
                      <th>Registros</th>
                      <th>Importe neto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.data.rows.map((r) => (
                      <tr key={r.actor_id + r.method + r.kind}>
                        <td>{r.actor_name}</td>
                        <td>{methodNames[r.method]}</td>
                        <td>{kindNames[r.kind]}</td>
                        <td>{r.entries}</td>
                        <td>{money(r.amount_minor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
