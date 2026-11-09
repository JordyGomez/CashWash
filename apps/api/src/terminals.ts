import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Audit, TenantAction } from './context.js';
import { HttpError, requireValue } from './errors.js';

// Terminales de pago presenciales (CardNET, AZUL; equipos Verifone, Ingenico, PAX...).
// Estado real: no hay contrato técnico, SDK, afiliación ni equipo de laboratorio. CashWash
// registra las terminales por empresa y sucursal y define el contrato de los adaptadores,
// pero cualquier cobro responde 409 sin crear transacciones ni simular aprobaciones.
//
// Flujo previsto: intención idempotente creada en el servidor → CashWash Bridge emparejado a
// la sucursal → la terminal procesa la tarjeta (CashWash nunca ve PAN, PIN ni CVV) → el
// Bridge devuelve la evidencia firmada → el servidor valida importe, terminal e intención →
// APPROVED/DECLINED. Si se pierde la respuesta, la intención queda UNKNOWN y se consulta al
// adquirente; nunca se aprueba por tiempo de espera ni se reintenta el cargo a ciegas.

export type TerminalIntent = { id: string; kind: 'SALE' | 'VOID' | 'REFUND'; amountMinor: number; currency: 'DOP' | 'USD'; reference?: string };
export type TerminalResult =
  | { status: 'APPROVED'; authorizationCode: string; rrn?: string; cardLast4?: string; cardBrand?: string; providerReference?: string }
  | { status: 'DECLINED'; providerReference?: string; message?: string }
  | { status: 'UNKNOWN'; reason: string };
export interface TerminalAdapter {
  readonly provider: 'CARDNET' | 'AZUL';
  readonly certified: boolean;
  charge(terminalSerial: string, intent: TerminalIntent): Promise<TerminalResult>;
  void(terminalSerial: string, intent: TerminalIntent, original: { authorizationCode: string; rrn?: string }): Promise<TerminalResult>;
  refund(terminalSerial: string, intent: TerminalIntent, original: { authorizationCode: string; rrn?: string }): Promise<TerminalResult>;
  query(terminalSerial: string, intentId: string): Promise<TerminalResult>;
  settle(terminalSerial: string): Promise<{ batch: string; count: number; totalMinor: number }>;
}
/** Transiciones válidas de una intención; ninguna lleva de UNKNOWN a APPROVED sin consulta. */
export const intentTransitions: Record<string, readonly string[]> = {
  CREATED: ['SENT', 'CANCELLED', 'EXPIRED'],
  SENT: ['APPROVED', 'DECLINED', 'UNKNOWN'],
  UNKNOWN: ['APPROVED', 'DECLINED', 'EXPIRED'],
  APPROVED: [], DECLINED: [], CANCELLED: [], EXPIRED: [],
};
export const adapters: Partial<Record<'CARDNET' | 'AZUL', TerminalAdapter>> = {};

const id = z.uuid();
export function registerTerminals(app: FastifyInstance, tenantAction: TenantAction, audit: Audit) {
  app.get('/v1/terminals', (request) => tenantAction(request, 'billing.read', false, async (sql, c) => {
    z.object({}).strict().parse(request.query);
    return sql.query(
      `SELECT id,branch_id,provider,device_family,model,serial_number,label,merchant_ref,status,version,created_at
       FROM payment_terminals WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY created_at,id`, [c.user.branch_id]);
  }));
  app.post('/v1/terminals', async (request, reply) => {
    const row = await tenantAction(request, 'modules.write', true, async (sql, c) => {
      const body = z.object({
        branchId: id, provider: z.enum(['CARDNET', 'AZUL']), deviceFamily: z.enum(['VERIFONE', 'INGENICO', 'PAX', 'OTHER']),
        model: z.string().trim().min(1).max(80).optional(), serialNumber: z.string().trim().regex(/^[A-Za-z0-9-]{3,40}$/),
        label: z.string().trim().min(1).max(80), merchantRef: z.string().trim().regex(/^[A-Za-z0-9-]{1,40}$/).optional(),
      }).strict().parse(request.body);
      if (c.user.branch_id && c.user.branch_id !== body.branchId) throw new HttpError(403, 'BRANCH_FORBIDDEN', 'Sucursal no autorizada');
      requireValue((await sql.query('SELECT id FROM branches WHERE id=$1', [body.branchId]))[0]);
      const created = (await sql.query(
        `INSERT INTO payment_terminals(id,tenant_id,branch_id,provider,device_family,model,serial_number,label,merchant_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,branch_id,provider,device_family,model,serial_number,label,merchant_ref,status,version`,
        [randomUUID(), c.user.tenant_id, body.branchId, body.provider, body.deviceFamily, body.model ?? null,
          body.serialNumber, body.label, body.merchantRef ?? null],
      ))[0]!;
      await audit(sql, c.user, 'terminal.registered', created.id as string, { provider: body.provider, branchId: body.branchId });
      return created;
    });
    return reply.code(201).send(row);
  });
  app.patch('/v1/terminals/:id', (request) => tenantAction(request, 'modules.write', true, async (sql, c) => {
    const terminalId = id.parse((request.params as { id: string }).id);
    const body = z.object({
      version: z.number().int().positive(), label: z.string().trim().min(1).max(80),
      status: z.enum(['PENDING_CERTIFICATION', 'ACTIVE', 'DISABLED']),
    }).strict().parse(request.body);
    const before = requireValue((await sql.query<{ provider: 'CARDNET' | 'AZUL'; version: number }>(
      'SELECT * FROM payment_terminals WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2) FOR UPDATE', [terminalId, c.user.branch_id]))[0]);
    if (before.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó la terminal; vuelve a cargarla');
    if (body.status === 'ACTIVE' && !adapters[before.provider]?.certified)
      throw new HttpError(409, 'TERMINAL_NOT_CERTIFIED', 'La integración con este adquirente todavía no está certificada; la terminal no puede activarse');
    const after = (await sql.query(
      'UPDATE payment_terminals SET label=$1,status=$2,version=version+1 WHERE id=$3 RETURNING id,label,status,version',
      [body.label, body.status, terminalId]))[0];
    await audit(sql, c.user, 'terminal.updated', terminalId, { before, after });
    return after;
  }));
  app.post('/v1/terminals/:id/charge', async (request) => {
    await tenantAction(request, 'billing.collect', true, async (sql, c) => {
      const terminalId = id.parse((request.params as { id: string }).id);
      z.object({ amountMinor: z.number().int().min(1).max(100000000), saleId: id.optional() }).strict().parse(request.body);
      const terminal = requireValue((await sql.query<{ provider: 'CARDNET' | 'AZUL'; status: string }>(
        'SELECT provider,status FROM payment_terminals WHERE id=$1 AND ($2::uuid IS NULL OR branch_id=$2)', [terminalId, c.user.branch_id]))[0]);
      if (terminal.status !== 'ACTIVE' || !adapters[terminal.provider]?.certified)
        throw new HttpError(409, 'TERMINAL_ADAPTER_NOT_AVAILABLE', 'La integración con la terminal no está disponible: requiere contrato, SDK, afiliación y certificación. No se procesó ningún cobro; registra el pago con tarjeta como cobro manual.');
    });
    throw new HttpError(409, 'TERMINAL_ADAPTER_NOT_AVAILABLE', 'No se procesó ningún cobro');
  });
}
