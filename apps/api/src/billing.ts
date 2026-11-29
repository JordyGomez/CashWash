import { requireFeature } from './features.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import type { Sql } from './database.js';
import type { Audit, Context, TenantAction } from './context.js';
import type { Permission } from '../../../packages/shared/src/modules.js';
import { HttpError, requireValue } from './errors.js';

const uuid = z.string().uuid();
const money = z.number().int().min(0).max(2000000000);
const reason = z.string().trim().min(5).max(500);
const reference = z.string().trim().min(1).max(120).nullable().default(null);
const methods = ['CASH', 'TRANSFER', 'INDEPENDENT_CARD'] as const;
type Method = (typeof methods)[number];
type Tender = {
  method: Method;
  amountMinor: number;
  reference: string | null;
  tenderedMinor: number | null;
};
const tender = z
  .object({
    method: z.enum(methods),
    amountMinor: money.positive(),
    reference,
    tenderedMinor: money.nullable().default(null),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.method !== 'CASH' && (!v.reference || v.tenderedMinor !== null))
      c.addIssue({
        code: 'custom',
        message: 'Transferencia y tarjeta independiente requieren referencia y no generan cambio',
      });
    if (v.method === 'CASH' && v.tenderedMinor !== null && v.tenderedMinor < v.amountMinor)
      c.addIssue({ code: 'custom', message: 'El efectivo recibido no cubre el importe aplicado' });
  });
const pageQuery = z.object({
  branchId: uuid.optional(),
  after: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
type Row = Record<string, unknown>;
type CashSession = Row & {
  id: string;
  branch_id: string;
  opened_by: string;
  state: string;
  version: number;
  opening_minor: number;
};
type FinancialOrder = Row & { id: string; branch_id: string; total_minor: number; state: string };
type Sale = Row & {
  id: string;
  total_minor: number;
  subtotal_minor: number;
  discount_minor: number;
  discount_reason: string;
};
type Command = { key: string; hash: string };
const integer = (v: unknown) => {
  const result = Number(v);
  if (!Number.isSafeInteger(result)) throw new Error('Importe fuera del rango seguro');
  return result;
};
const paginate = <T extends { id: unknown }>(rows: T[], limit: number) => ({
  items: rows.slice(0, limit),
  hasMore: rows.length > limit,
  nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
});
function visible(row: Row) {
  const {
    request_hash: _request,
    idempotency_key: _key,
    close_hash: _close,
    close_key: _closeKey,
    ...result
  } = row;
  return result;
}

export function registerBilling(app: FastifyInstance, tenantAction: TenantAction, audit: Audit) {
  app.addHook('onSend', async (request, reply, payload) => {
    if (/^\/v1\/(cash|billing)(\/|$)/.test(request.url)) reply.header('Cache-Control', 'no-store');
    return payload;
  });
  async function branch(sql: Sql, c: Context, id: string) {
    if (c.user.branch_id && c.user.branch_id !== id)
      throw new HttpError(404, 'NOT_FOUND', 'Sucursal no disponible');
    return requireValue(
      (await sql.query('SELECT id,name,address FROM branches WHERE id=$1', [id]))[0],
    );
  }
  async function writable(sql: Sql, c: Context) {
    if (!c.license.entitled_modules.includes('billing'))
      throw new HttpError(403, 'MODULE_NOT_ENTITLED', 'Cobros no está incluido en la licencia');
    if (
      !(
        await sql.query<{ enabled: boolean }>(
          "SELECT enabled FROM tenant_modules WHERE module_key='billing'",
        )
      )[0]?.enabled
    )
      throw new HttpError(403, 'MODULE_DISABLED', 'Activa Caja y cobros en Configuración');
  }
  async function replay<T extends Row>(
    sql: Sql,
    table: 'cash_sessions' | 'payment_receipts' | 'payment_refunds' | 'cash_movements',
    command: Command,
    c: Context,
  ) {
    const row = (
      await sql.query<T>(
        'SELECT * FROM ' +
          table +
          ' WHERE idempotency_key=$1 AND ($2::uuid IS NULL OR branch_id=$2)',
        [command.key, c.user.branch_id],
      )
    )[0];
    if (row && row.request_hash !== command.hash)
      throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'La clave ya corresponde a otra solicitud');
    return row;
  }
  function post<T>(
    path: string,
    permission: Permission,
    schema: z.ZodType<T>,
    work: (
      sql: Sql,
      c: Context,
      body: T,
      command: Command,
      request: FastifyRequest,
    ) => Promise<{ value: unknown; replayed?: boolean }>,
  ) {
    app.post(path, async (request, reply) => {
      const result = await tenantAction(request, permission, true, async (sql, c) => {
        await writable(sql, c);
        z.object({}).strict().parse(request.query);
        const body = schema.parse(request.body),
          key = uuid.parse(request.headers['idempotency-key']);
        const hash = createHash('sha256')
          .update(JSON.stringify({ path: request.url, actorId: c.user.id, body }))
          .digest('hex');
        return work(sql, c, body, { key, hash }, request);
      });
      return reply
        .code(result.replayed ? 200 : 201)
        .header('Cache-Control', 'no-store')
        .header('Idempotent-Replayed', String(Boolean(result.replayed)))
        .send(result.value);
    });
  }
  async function order(sql: Sql, c: Context, id: string, lock = false) {
    return requireValue(
      (
        await sql.query<FinancialOrder>(
          'SELECT * FROM wash_orders WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2)' +
            (lock ? ' FOR UPDATE' : ''),
          [id, c.user.branch_id],
        )
      )[0],
    );
  }
  async function session(sql: Sql, c: Context, id: string, write = false, lock = write) {
    const row = requireValue(
      (
        await sql.query<CashSession>(
          'SELECT * FROM cash_sessions WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2)' +
            (lock ? ' FOR UPDATE' : ''),
          [id, c.user.branch_id],
        )
      )[0],
    );
    if (write && row.state !== 'OPEN')
      throw new HttpError(409, 'CASH_CLOSED', 'El turno de caja está cerrado');
    if (write && row.opened_by !== c.user.id && !c.permissions.includes('cash.manage'))
      throw new HttpError(403, 'CASH_OPERATOR_REQUIRED', 'Utiliza tu propio turno de caja');
    return row;
  }
  async function cashBalance(sql: Sql, row: CashSession) {
    const sum = (
      await sql.query(
        "SELECT coalesce(sum(amount_minor),0)::text AS total FROM cash_movements WHERE session_id=$1 AND method='CASH'",
        [row.id],
      )
    )[0]!;
    return integer(row.opening_minor + integer(sum.total));
  }
  async function sessionView(sql: Sql, row: CashSession) {
    const actors = await sql.query<{ id: string; display_name: string }>(
      'SELECT id,display_name FROM auth_users WHERE tenant_id=$1 AND id=ANY($2::uuid[])',
      [row.tenant_id, [row.opened_by, row.closed_by].filter(Boolean)],
    );
    const byMethod = await sql.query(
      "SELECT method,coalesce(sum(amount_minor) FILTER (WHERE kind='PAYMENT'),0)::text AS collected_minor,coalesce(-sum(amount_minor) FILTER (WHERE kind='REFUND'),0)::text AS refunded_minor,coalesce(sum(amount_minor) FILTER (WHERE kind IN ('CASH_IN','CASH_OUT')),0)::text AS adjusted_minor FROM cash_movements WHERE session_id=$1 GROUP BY method ORDER BY method",
      [row.id],
    );
    return {
      ...visible(row),
      opened_by_name:
        actors.find((actor) => actor.id === row.opened_by)?.display_name ?? row.opened_by,
      closed_by_name: actors.find((actor) => actor.id === row.closed_by)?.display_name ?? null,
      expected_minor:
        row.expected_minor === null ? await cashBalance(sql, row) : integer(row.expected_minor),
      counted_minor: row.counted_minor === null ? null : integer(row.counted_minor),
      difference_minor: row.difference_minor === null ? null : integer(row.difference_minor),
      byMethod: byMethod.map((r) => ({
        method: r.method,
        collectedMinor: integer(r.collected_minor),
        refundedMinor: integer(r.refunded_minor),
        adjustedMinor: integer(r.adjusted_minor),
      })),
    };
  }
  async function balance(sql: Sql, value: FinancialOrder) {
    const sale = (
      await sql.query<Sale>('SELECT * FROM internal_sales WHERE order_id=$1', [value.id])
    )[0];
    const totals = (
      await sql.query(
        'SELECT coalesce(sum(p.amount_minor),0)::text AS gross,coalesce(sum(p.amount_minor) FILTER (WHERE r.id IS NOT NULL),0)::text AS refunded FROM payment_receipts p LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE p.sale_id=$1',
        [sale?.id ?? null],
      )
    )[0]!;
    const gross = integer(totals.gross),
      refunded = integer(totals.refunded),
      paid = gross - refunded,
      total = sale?.total_minor ?? value.total_minor;
    return {
      sale: sale ?? null,
      subtotalMinor: sale?.subtotal_minor ?? value.total_minor,
      discountMinor: sale?.discount_minor ?? 0,
      totalMinor: total,
      grossPaidMinor: gross,
      refundedMinor: refunded,
      paidMinor: paid,
      dueMinor: total - paid,
      paymentState:
        paid === total ? 'PAID' : paid > 0 ? 'PARTIAL' : refunded > 0 ? 'REFUNDED' : 'PENDING',
    };
  }
  async function receipt(sql: Sql, c: Context, id: string) {
    const row = requireValue(
      (
        await sql.query<
          Row & {
            id: string;
            branch_id: string;
            amount_minor: number;
            tenders: Tender[];
            refund_id: string | null;
          }
        >(
          'SELECT p.*,r.id AS refund_id,CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object($$id$$,r.id,$$reason$$,r.reason,$$reference$$,r.reference,$$actorName$$,r.actor_name,$$recordedAt$$,r.recorded_at,$$sessionId$$,r.session_id) END AS refund FROM payment_receipts p LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE p.id=$1 AND ($2::uuid IS NULL OR p.branch_id=$2)',
          [id, c.user.branch_id],
        )
      )[0],
    );
    const sale = requireValue(
      (await sql.query<Sale>('SELECT * FROM internal_sales WHERE id=$1', [row.sale_id]))[0],
    );
    return {
      ...visible(row),
      id: row.id,
      branch_id: row.branch_id,
      amount_minor: row.amount_minor,
      tenders: row.tenders,
      refund_id: row.refund_id,
      sale,
      kind: 'INTERNAL_RECEIPT',
      recording: 'MANUAL',
      fiscal: false,
    };
  }
  async function ledger(
    sql: Sql,
    c: Context,
    row: CashSession,
    kind: string,
    method: Method,
    amount: number,
    note: string,
    paymentId: string | null = null,
    refundId: string | null = null,
    command?: Command,
  ) {
    return (
      await sql.query(
        'INSERT INTO cash_movements(id,tenant_id,branch_id,session_id,actor_id,kind,method,amount_minor,note,payment_id,refund_id,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *',
        [
          randomUUID(),
          c.user.tenant_id,
          row.branch_id,
          row.id,
          c.user.id,
          kind,
          method,
          amount,
          note,
          paymentId,
          refundId,
          command?.key ?? null,
          command?.hash ?? null,
        ],
      )
    )[0]!;
  }
  async function touch(sql: Sql, row: CashSession) {
    if ((await cashBalance(sql, row)) < 0)
      throw new HttpError(
        409,
        'INSUFFICIENT_CASH',
        'El movimiento dejaría la caja sin efectivo suficiente',
      );
    await sql.query('UPDATE cash_sessions SET version=version+1 WHERE id=$1', [row.id]);
  }

  app.get('/v1/cash/registers', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const q = z.object({ branchId: uuid.optional() }).strict().parse(request.query);
      if (q.branchId) await branch(sql, c, q.branchId);
      return sql.query(
        "SELECT r.*,s.id AS open_session_id,s.opened_by FROM cash_registers r LEFT JOIN cash_sessions s ON s.register_id=r.id AND s.tenant_id=r.tenant_id AND s.state='OPEN' WHERE ($1::uuid IS NULL OR r.branch_id=$1) ORDER BY r.name,r.id",
        [q.branchId ?? c.user.branch_id],
      );
    }),
  );
  app.post('/v1/cash/registers', async (request, reply) =>
    reply.code(201).send(
      await tenantAction(request, 'cash.manage', true, async (sql, c) => {
        await writable(sql, c);
        const b = z
          .object({ branchId: uuid, name: z.string().trim().min(1).max(120) })
          .strict()
          .parse(request.body);
        await branch(sql, c, b.branchId);
        const row = (
          await sql.query(
            'INSERT INTO cash_registers(id,tenant_id,branch_id,name) VALUES ($1,$2,$3,$4) RETURNING *',
            [randomUUID(), c.user.tenant_id, b.branchId, b.name],
          )
        )[0]!;
        await audit(sql, c.user, 'cash.register_created', row.id as string);
        return row;
      }),
    ),
  );
  post(
    '/v1/cash/sessions',
    'cash.open',
    z.object({ registerId: uuid, openingMinor: money.max(1000000000) }).strict(),
    async (sql, c, b, cmd) => {
      const existing = await replay<CashSession>(sql, 'cash_sessions', cmd, c);
      if (existing) return { value: await sessionView(sql, existing), replayed: true };
      const register = requireValue(
        (
          await sql.query(
            'SELECT * FROM cash_registers WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2)',
            [b.registerId, c.user.branch_id],
          )
        )[0],
      );
      if (
        (
          await sql.query("SELECT id FROM cash_sessions WHERE register_id=$1 AND state='OPEN'", [
            register.id,
          ])
        ).length
      )
        throw new HttpError(409, 'CASH_ALREADY_OPEN', 'Esta caja ya tiene un turno abierto');
      const row = (
        await sql.query<CashSession>(
          'INSERT INTO cash_sessions(id,tenant_id,branch_id,register_id,opened_by,opening_minor,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
          [
            randomUUID(),
            c.user.tenant_id,
            register.branch_id,
            register.id,
            c.user.id,
            b.openingMinor,
            cmd.key,
            cmd.hash,
          ],
        )
      )[0]!;
      await audit(sql, c.user, 'cash.opened', row.id, { openingMinor: b.openingMinor });
      return { value: await sessionView(sql, row) };
    },
  );
  app.get('/v1/cash/sessions', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const q = pageQuery.strict().parse(request.query);
      if (q.branchId) await branch(sql, c, q.branchId);
      const rows = await sql.query<Row & { id: string }>(
        'SELECT s.id,s.branch_id,s.register_id,s.opened_by,s.opened_at,s.state,s.closed_at,s.counted_minor::text,s.difference_minor::text,r.name AS register_name FROM cash_sessions s JOIN cash_registers r ON r.id=s.register_id AND r.tenant_id=s.tenant_id WHERE ($1::uuid IS NULL OR s.branch_id=$1) AND ($2::uuid IS NULL OR s.id>$2) ORDER BY s.id LIMIT $3',
        [q.branchId ?? c.user.branch_id, q.after ?? null, q.limit + 1],
      );
      return paginate(
        rows.map((r) => ({
          ...r,
          counted_minor: r.counted_minor === null ? null : integer(r.counted_minor),
          difference_minor: r.difference_minor === null ? null : integer(r.difference_minor),
        })),
        q.limit,
      );
    }),
  );
  app.get('/v1/cash/sessions/:id', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) =>
      sessionView(sql, await session(sql, c, uuid.parse((request.params as { id: string }).id))),
    ),
  );
  app.get('/v1/cash/sessions/:id/movements', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const current = await session(sql, c, uuid.parse((request.params as { id: string }).id));
      const q = pageQuery.omit({ branchId: true }).strict().parse(request.query);
      return paginate(
        await sql.query<Row & { id: string }>(
          'SELECT m.id,m.kind,m.method,m.amount_minor,m.note,m.payment_id,m.refund_id,m.actor_id,m.recorded_at,u.display_name AS actor_name FROM cash_movements m JOIN auth_users u ON u.id=m.actor_id AND u.tenant_id=m.tenant_id WHERE m.session_id=$1 AND ($2::uuid IS NULL OR m.id>$2) ORDER BY m.id LIMIT $3',
          [current.id, q.after ?? null, q.limit + 1],
        ),
        q.limit,
      );
    }),
  );
  post(
    '/v1/cash/sessions/:id/movements',
    'cash.adjust',
    z
      .object({ kind: z.enum(['CASH_IN', 'CASH_OUT']), amountMinor: money.positive(), reason })
      .strict(),
    async (sql, c, b, cmd, request) => {
      const prior = await replay(sql, 'cash_movements', cmd, c);
      if (prior) return { value: visible(prior), replayed: true };
      const row = await session(sql, c, uuid.parse((request.params as { id: string }).id), true);
      if (b.kind === 'CASH_OUT' && b.amountMinor > (await cashBalance(sql, row)))
        throw new HttpError(
          409,
          'INSUFFICIENT_CASH',
          'La salida supera el efectivo esperado de la caja',
        );
      const entry = await ledger(
        sql,
        c,
        row,
        b.kind,
        'CASH',
        b.kind === 'CASH_IN' ? b.amountMinor : -b.amountMinor,
        b.reason,
        null,
        null,
        cmd,
      );
      await touch(sql, row);
      await audit(sql, c.user, 'cash.movement_recorded', entry.id as string, {
        sessionId: row.id,
        kind: b.kind,
        amountMinor: b.amountMinor,
        reason: b.reason,
      });
      return { value: visible(entry) };
    },
  );
  post(
    '/v1/cash/sessions/:id/close',
    'cash.close',
    z
      .object({
        version: z.number().int().positive(),
        countedMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        note: z.string().trim().max(500).default(''),
      })
      .strict(),
    async (sql, c, b, cmd, request) => {
      const row = await session(
        sql,
        c,
        uuid.parse((request.params as { id: string }).id),
        false,
        true,
      );
      if (row.state === 'CLOSED') {
        if (row.close_key === cmd.key && row.close_hash === cmd.hash)
          return { value: await sessionView(sql, row), replayed: true };
        throw new HttpError(409, 'CASH_CLOSED', 'El turno ya está cerrado');
      }
      await session(sql, c, row.id, true);
      if (row.version !== b.version)
        throw new HttpError(
          409,
          'STALE_VERSION',
          'La caja cambió; vuelve a consultar el arqueo antes de cerrar',
        );
      const expected = await cashBalance(sql, row),
        difference = b.countedMinor - expected;
      if (difference !== 0 && b.note.length < 5)
        throw new HttpError(400, 'REASON_REQUIRED', 'Explica la diferencia del arqueo');
      const closed = (
        await sql.query<CashSession>(
          "UPDATE cash_sessions SET state='CLOSED',version=version+1,closed_by=$1,closed_at=now(),expected_minor=$2,counted_minor=$3,difference_minor=$4,closing_note=$5,close_key=$6,close_hash=$7 WHERE id=$8 RETURNING *",
          [c.user.id, expected, b.countedMinor, difference, b.note, cmd.key, cmd.hash, row.id],
        )
      )[0]!;
      await audit(sql, c.user, 'cash.closed', row.id, {
        expectedMinor: expected,
        countedMinor: b.countedMinor,
        differenceMinor: difference,
        reason: b.note,
      });
      return { value: await sessionView(sql, closed) };
    },
  );

  app.get('/v1/billing/orders', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const q = pageQuery
        .extend({
          scope: z.enum(['PENDING', 'ALL']).default('PENDING'),
          search: z.string().trim().max(40).default(''),
        })
        .strict()
        .parse(request.query);
      if (q.branchId) await branch(sql, c, q.branchId);
      const rows = await sql.query<Row & { id: string }>(
        `SELECT o.id,o.branch_id,o.state,o.created_at,v.plate,coalesce(s.total_minor,o.total_minor) AS total_minor,coalesce(s.discount_minor,0) AS discount_minor,coalesce(p.paid,0)::text AS paid_minor,(coalesce(s.total_minor,o.total_minor)-coalesce(p.paid,0))::text AS due_minor FROM wash_orders o JOIN vehicles v ON v.id=o.vehicle_id AND v.tenant_id=o.tenant_id LEFT JOIN internal_sales s ON s.order_id=o.id AND s.tenant_id=o.tenant_id LEFT JOIN (SELECT p.sale_id,sum(p.amount_minor) AS paid FROM payment_receipts p LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE r.id IS NULL GROUP BY p.sale_id) p ON p.sale_id=s.id WHERE ($1::uuid IS NULL OR o.branch_id=$1) AND ($2::uuid IS NULL OR o.id>$2) AND ($3::boolean OR (o.state<>'CANCELLED' AND coalesce(s.total_minor,o.total_minor)>coalesce(p.paid,0))) AND ($4='' OR coalesce(v.plate,'') ILIKE '%'||$4||'%' OR o.id::text ILIKE '%'||$4||'%') ORDER BY o.id LIMIT $5`,
        [q.branchId ?? c.user.branch_id, q.after ?? null, q.scope === 'ALL', q.search, q.limit + 1],
      );
      return paginate(
        rows.map((r) => ({
          ...r,
          paid_minor: integer(r.paid_minor),
          due_minor: integer(r.due_minor),
        })),
        q.limit,
      );
    }),
  );
  app.get('/v1/billing/orders/:id', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const current = await order(sql, c, uuid.parse((request.params as { id: string }).id));
      const account = await balance(sql, current);
      const lines = await sql.query(
        'SELECT name,duration_minutes,amount_minor FROM wash_order_lines WHERE order_id=$1 ORDER BY id',
        [current.id],
      );
      const receipts = await sql.query(
        'SELECT p.id,p.amount_minor,p.actor_name,p.recorded_at,r.id AS refund_id FROM payment_receipts p LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE p.sale_id=$1 ORDER BY p.recorded_at,p.id',
        [account.sale?.id ?? null],
      );
      return {
        order: { id: current.id, branch_id: current.branch_id, state: current.state },
        ...account,
        lines,
        receipts,
      };
    }),
  );
  const paymentSchema = z
    .object({
      orderId: uuid,
      sessionId: uuid,
      tenders: z
        .array(tender)
        .max(3)
        .refine(
          (v) => new Set(v.map((t) => t.method)).size === v.length,
          'No repitas medios de pago',
        )
        .transform((v) => v.sort((a, b) => a.method.localeCompare(b.method))),
      allowPartial: z.boolean().default(false),
      discountMinor: money.optional(),
      discountReason: z.string().trim().max(500).default(''),
    })
    .strict();
  post('/v1/billing/payments', 'billing.collect', paymentSchema, async (sql, c, b, cmd) => {
    const prior = await replay(sql, 'payment_receipts', cmd, c);
    if (prior) return { value: await receipt(sql, c, prior.id as string), replayed: true };
    const current = await order(sql, c, b.orderId, true);
    if (current.state === 'CANCELLED')
      throw new HttpError(409, 'ORDER_CANCELLED', 'No se cobra una orden cancelada');
    const drawer = await session(sql, c, b.sessionId, true);
    if (drawer.branch_id !== current.branch_id)
      throw new HttpError(
        409,
        'BRANCH_MISMATCH',
        'La orden y la caja deben pertenecer a la misma sucursal',
      );
    const account = await balance(sql, current);
    let sale = account.sale;
    const discount = b.discountMinor ?? sale?.discount_minor ?? 0;
    if (!sale && discount > 0) await requireFeature(sql, 'discounts');
    if (
      sale &&
      (discount !== sale.discount_minor ||
        (b.discountReason && b.discountReason !== sale.discount_reason))
    )
      throw new HttpError(
        409,
        'DISCOUNT_LOCKED',
        'El importe del recibo ya está fijado; utiliza el proceso de reembolso',
      );
    if (!sale && discount > 0 && !c.permissions.includes('billing.discount'))
      throw new HttpError(403, 'DISCOUNT_FORBIDDEN', 'Tu rol no autoriza descuentos');
    if (!sale && discount > 0 && b.discountReason.length < 5)
      throw new HttpError(400, 'REASON_REQUIRED', 'Explica el descuento autorizado');
    if (discount > current.total_minor)
      throw new HttpError(400, 'INVALID_DISCOUNT', 'El descuento supera el importe original');
    if (b.allowPartial && !c.permissions.includes('billing.partial'))
      throw new HttpError(403, 'PARTIAL_FORBIDDEN', 'Tu rol no autoriza pagos parciales');
    const amount = b.tenders.reduce((sum, t) => sum + t.amountMinor, 0),
      due = account.dueMinor - (sale ? 0 : discount);
    if (amount > due || amount > 2000000000)
      throw new HttpError(409, 'OVERPAYMENT', 'El importe supera el saldo pendiente');
    if ((amount === 0 && (due > 0 || sale)) || (!b.allowPartial && amount !== due))
      throw new HttpError(
        409,
        'PAYMENT_AMOUNT',
        'El pago debe cubrir el saldo; los abonos parciales requieren autorización',
      );
    if (!sale) {
      const merchant = (await sql.query('SELECT name,legal_name,rnc FROM tenants'))[0]!,
        location = await branch(sql, c, current.branch_id);
      const vehicle = (
        await sql.query('SELECT plate,make,model,category FROM vehicles WHERE id=$1', [
          current.vehicle_id,
        ])
      )[0]!;
      const customer = current.customer_id
        ? (await sql.query('SELECT name,rnc FROM customers WHERE id=$1', [current.customer_id]))[0]
        : null;
      const lines = await sql.query(
        'SELECT name,duration_minutes,amount_minor FROM wash_order_lines WHERE order_id=$1 ORDER BY id',
        [current.id],
      );
      const snapshot = {
        merchant,
        branch: location,
        vehicle,
        customer: customer ?? null,
        lines,
        orderId: current.id,
      };
      sale = (
        await sql.query<Sale>(
          'INSERT INTO internal_sales(id,tenant_id,branch_id,order_id,subtotal_minor,discount_minor,total_minor,discount_reason,issued_by,snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
          [
            randomUUID(),
            c.user.tenant_id,
            current.branch_id,
            current.id,
            current.total_minor,
            discount,
            current.total_minor - discount,
            b.discountReason,
            c.user.id,
            JSON.stringify(snapshot),
          ],
        )
      )[0]!;
      await audit(sql, c.user, 'billing.sale_recorded', sale.id, {
        orderId: current.id,
        subtotalMinor: current.total_minor,
        discountMinor: discount,
        discountReason: b.discountReason,
      });
    }
    const normalized = b.tenders.map((t) => ({
      ...t,
      tenderedMinor: t.method === 'CASH' ? (t.tenderedMinor ?? t.amountMinor) : null,
      changeMinor: t.method === 'CASH' ? (t.tenderedMinor ?? t.amountMinor) - t.amountMinor : 0,
    }));
    const payment = (
      await sql.query(
        'INSERT INTO payment_receipts(id,tenant_id,branch_id,sale_id,session_id,actor_id,actor_name,amount_minor,tenders,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [
          randomUUID(),
          c.user.tenant_id,
          current.branch_id,
          sale.id,
          drawer.id,
          c.user.id,
          c.user.display_name,
          amount,
          JSON.stringify(normalized),
          cmd.key,
          cmd.hash,
        ],
      )
    )[0]!;
    for (const part of normalized)
      await ledger(
        sql,
        c,
        drawer,
        'PAYMENT',
        part.method,
        part.amountMinor,
        part.reference ?? 'Pago en efectivo',
        payment.id as string,
      );
    await touch(sql, drawer);
    await audit(sql, c.user, 'billing.payment_recorded', payment.id as string, {
      orderId: current.id,
      sessionId: drawer.id,
      amountMinor: amount,
      methods: normalized.map((t) => t.method),
      manual: true,
    });
    return { value: await receipt(sql, c, payment.id as string) };
  });
  app.get('/v1/billing/payments', (request) =>
    tenantAction(request, 'billing.read', false, async (sql, c) => {
      const q = pageQuery.strict().parse(request.query);
      if (q.branchId) await branch(sql, c, q.branchId);
      return paginate(
        await sql.query<Row & { id: string }>(
          'SELECT p.id,p.branch_id,p.session_id,p.actor_name,p.amount_minor,p.recorded_at,s.order_id,r.id AS refund_id FROM payment_receipts p JOIN internal_sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id LEFT JOIN payment_refunds r ON r.payment_id=p.id AND r.tenant_id=p.tenant_id WHERE ($1::uuid IS NULL OR p.branch_id=$1) AND ($2::uuid IS NULL OR p.id>$2) ORDER BY p.id LIMIT $3',
          [q.branchId ?? c.user.branch_id, q.after ?? null, q.limit + 1],
        ),
        q.limit,
      );
    }),
  );
  app.get('/v1/billing/payments/:id', (request) =>
    tenantAction(request, 'billing.read', false, (sql, c) =>
      receipt(sql, c, uuid.parse((request.params as { id: string }).id)),
    ),
  );
  post(
    '/v1/billing/payments/:id/refund',
    'billing.refund',
    z.object({ sessionId: uuid, reason, reference }).strict(),
    async (sql, c, b, cmd, request) => {
      await requireFeature(sql, 'refunds');
      const prior = await replay(sql, 'payment_refunds', cmd, c);
      if (prior) return { value: visible(prior), replayed: true };
      const payment = await receipt(sql, c, uuid.parse((request.params as { id: string }).id));
      const sale = payment.sale as Sale,
        tenders = payment.tenders as Tender[];
      await order(sql, c, sale.order_id as string, true);
      if (payment.refund_id)
        throw new HttpError(409, 'ALREADY_REFUNDED', 'Este recibo ya fue reembolsado');
      if (payment.amount_minor === 0)
        throw new HttpError(409, 'NOTHING_TO_REFUND', 'Este recibo no tiene dinero para devolver');
      const drawer = await session(sql, c, b.sessionId, true);
      if (drawer.branch_id !== payment.branch_id)
        throw new HttpError(
          409,
          'BRANCH_MISMATCH',
          'El reembolso debe registrarse en la misma sucursal',
        );
      if (tenders.some((t) => t.method !== 'CASH') && !b.reference)
        throw new HttpError(
          400,
          'REFERENCE_REQUIRED',
          'Indica la referencia del reembolso realizado fuera del sistema',
        );
      const cash = tenders.find((t) => t.method === 'CASH')?.amountMinor ?? 0;
      if (cash > (await cashBalance(sql, drawer)))
        throw new HttpError(
          409,
          'INSUFFICIENT_CASH',
          'El turno no dispone del efectivo esperado para este reembolso',
        );
      const refund = (
        await sql.query(
          'INSERT INTO payment_refunds(id,tenant_id,branch_id,payment_id,session_id,actor_id,actor_name,reason,reference,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
          [
            randomUUID(),
            c.user.tenant_id,
            drawer.branch_id,
            payment.id,
            drawer.id,
            c.user.id,
            c.user.display_name,
            b.reason,
            b.reference,
            cmd.key,
            cmd.hash,
          ],
        )
      )[0]!;
      for (const part of tenders)
        await ledger(
          sql,
          c,
          drawer,
          'REFUND',
          part.method,
          -part.amountMinor,
          b.reason,
          payment.id as string,
          refund.id as string,
        );
      await touch(sql, drawer);
      await audit(sql, c.user, 'billing.refunded', refund.id as string, {
        paymentId: payment.id,
        amountMinor: payment.amount_minor,
        reason: b.reason,
        manual: true,
      });
      return { value: visible(refund) };
    },
  );
  app.get('/v1/billing/reports', (request) =>
    tenantAction(request, 'billing.reports', false, async (sql, c) => {
      await requireFeature(sql, 'reports');
      const q = z
        .object({ branchId: uuid.optional(), from: z.iso.datetime(), until: z.iso.datetime() })
        .strict()
        .refine(
          (v) =>
            new Date(v.until).getTime() > new Date(v.from).getTime() &&
            new Date(v.until).getTime() - new Date(v.from).getTime() <= 31 * 86400000,
          'Consulta un período de hasta 31 días',
        )
        .parse(request.query);
      if (q.branchId) await branch(sql, c, q.branchId);
      const rows = await sql.query(
        'SELECT m.actor_id,u.display_name AS actor_name,m.method,m.kind,sum(m.amount_minor)::text AS amount_minor,count(*)::int AS entries FROM cash_movements m JOIN auth_users u ON u.id=m.actor_id AND u.tenant_id=m.tenant_id WHERE ($1::uuid IS NULL OR m.branch_id=$1) AND m.recorded_at >= $2 AND m.recorded_at < $3 GROUP BY m.actor_id,u.display_name,m.method,m.kind ORDER BY u.display_name,m.method,m.kind',
        [q.branchId ?? c.user.branch_id, q.from, q.until],
      );
      return {
        from: q.from,
        until: q.until,
        currency: 'DOP',
        basis: 'MANUAL_CASH_LEDGER',
        rows: rows.map((r) => ({ ...r, amount_minor: integer(r.amount_minor) })),
      };
    }),
  );
}
