import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { splitByShares } from './commercial.js';
import { platformAdmin, platformAudit, type CurrentUser } from './platform-auth.js';

// Reparto interno de los cobros de suscripción entre los beneficiarios de LosYordis.
// Ni AZUL ni CardNET documentan públicamente un reparto automático entre beneficiarios
// (la «captura múltiple» de AZUL es otra cosa: varias capturas de una preautorización).
// Por eso el cobro llega a una cuenta empresarial y la distribución se registra aquí;
// las transferencias las hace una persona en su banco y luego se anotan con su referencia.

type Beneficiary = { id: string; display_name: string; share_bps: number; active: boolean };

export async function recordAllocations(
  sql: Sql,
  input: { tenantId: string; paymentId: string; grossMinor: number; feeMinor?: number; currency: string; actorId: string },
) {
  const beneficiaries = await sql.query<Beneficiary>(
    'SELECT id,display_name,share_bps,active FROM platform_beneficiaries WHERE active ORDER BY display_name,id',
  );
  // Si las participaciones no suman 100 % no se inventa un reparto: el pago queda sin asignar
  // y aparece como pendiente de revisión en el panel.
  if (beneficiaries.reduce((sum, b) => sum + b.share_bps, 0) !== 10000) return [];
  const fee = input.feeMinor ?? 0;
  const parts = splitByShares(input.grossMinor - fee, beneficiaries);
  for (const part of parts)
    await sql.query(
      `INSERT INTO revenue_allocations(id,tenant_id,payment_id,beneficiary_id,currency,gross_minor,fee_minor,share_bps,amount_minor,recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [randomUUID(), input.tenantId, input.paymentId, part.beneficiary.id, input.currency,
        input.grossMinor, fee, part.beneficiary.share_bps, part.amount, input.actorId],
    );
  return parts;
}

const bankText = z.string().trim().min(1).max(120);
export function registerRevenue(app: FastifyInstance, db: Database, currentUser: CurrentUser) {
  const admin = platformAdmin(currentUser);
  app.get('/v1/platform/beneficiaries', async (request, reply) => {
    await admin(request);
    const rows = await db.tx((sql) => sql.query(
      'SELECT id,display_name,share_bps,bank_name,account_holder,account_last4,active,version FROM platform_beneficiaries ORDER BY display_name,id',
    ));
    return reply.header('Cache-Control', 'no-store').send(rows);
  });
  // Solo datos de identificación: banco, titular y últimos cuatro dígitos.
  // La participación no se cambia desde aquí: requiere acuerdo de ambos fundadores y una migración.
  app.patch('/v1/platform/beneficiaries/:id', async (request, reply) => {
    const user = await admin(request), id = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({
      version: z.number().int().positive(),
      bankName: bankText.nullable(),
      accountHolder: bankText.nullable(),
      accountLast4: z.string().regex(/^\d{4}$/).nullable(),
      reason: z.string().trim().min(10).max(500),
    }).strict().parse(request.body);
    const row = await db.tx(async (sql) => {
      const before = requireValue((await sql.query<{ version: number }>('SELECT * FROM platform_beneficiaries WHERE id=$1 FOR UPDATE', [id]))[0]);
      if (before.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona modificó este beneficiario; vuelve a abrirlo');
      const after = (await sql.query(
        `UPDATE platform_beneficiaries SET bank_name=$1,account_holder=$2,account_last4=$3,version=version+1 WHERE id=$4
         RETURNING id,display_name,share_bps,bank_name,account_holder,account_last4,active,version`,
        [body.bankName, body.accountHolder, body.accountLast4, id],
      ))[0];
      await platformAudit(sql, user.id, 'beneficiary.updated', id, { reason: body.reason, before, after });
      return after;
    });
    return reply.header('Cache-Control', 'no-store').send(row);
  });
  app.get('/v1/platform/allocations', async (request, reply) => {
    await admin(request);
    const query = z.object({
      status: z.enum(['PENDING_TRANSFER', 'TRANSFERRED', 'RECONCILED']).optional(),
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).strict().parse(request.query);
    const result = await db.tx(async (sql) => {
      if (query.cursor) requireValue((await sql.query('SELECT id FROM revenue_allocations WHERE id=$1', [query.cursor]))[0]);
      const rows = await sql.query<{ id: string }>(
        `SELECT a.id,a.tenant_id,a.payment_id,a.beneficiary_id,b.display_name AS beneficiary_name,a.currency,
           a.gross_minor::float8 AS gross_minor,a.fee_minor::float8 AS fee_minor,a.share_bps,
           a.amount_minor::float8 AS amount_minor,a.status,a.transfer_reference,a.transferred_at,a.version,a.created_at
         FROM revenue_allocations a JOIN platform_beneficiaries b ON b.id=a.beneficiary_id
         WHERE ($1::text IS NULL OR a.status=$1)
           AND ($2::uuid IS NULL OR (a.created_at,a.id)<(SELECT created_at,id FROM revenue_allocations WHERE id=$2))
         ORDER BY a.created_at DESC,a.id DESC LIMIT $3`,
        [query.status ?? null, query.cursor ?? null, query.limit + 1],
      );
      const totals = await sql.query(
        `SELECT b.display_name AS beneficiary_name,a.currency,a.status,sum(a.amount_minor)::float8 AS amount_minor
         FROM revenue_allocations a JOIN platform_beneficiaries b ON b.id=a.beneficiary_id
         GROUP BY b.display_name,a.currency,a.status ORDER BY b.display_name,a.currency,a.status`,
      );
      return {
        items: rows.slice(0, query.limit), totals,
        hasMore: rows.length > query.limit,
        nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null,
      };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  // Anota una transferencia hecha por una persona en su banco. No la ejecuta ni la simula.
  app.post('/v1/platform/allocations/:id/transfer', async (request, reply) => {
    const user = await admin(request), id = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({
      version: z.number().int().positive(),
      reference: z.string().trim().min(1).max(120),
      transferredAt: z.iso.datetime(),
    }).strict().parse(request.body);
    if (Date.parse(body.transferredAt) > Date.now() + 300000)
      throw new HttpError(400, 'FUTURE_TRANSFER', 'La fecha de la transferencia no puede ser futura');
    const row = await db.tx(async (sql) => {
      const before = requireValue((await sql.query<{ version: number; status: string }>('SELECT * FROM revenue_allocations WHERE id=$1 FOR UPDATE', [id]))[0]);
      if (before.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona actualizó este reparto; vuelve a cargarlo');
      if (before.status !== 'PENDING_TRANSFER') throw new HttpError(409, 'ALREADY_TRANSFERRED', 'Este reparto ya tiene una transferencia anotada');
      const after = (await sql.query(
        `UPDATE revenue_allocations SET status='TRANSFERRED',transfer_reference=$1,transferred_at=$2,version=version+1 WHERE id=$3 RETURNING id,status,version`,
        [body.reference, body.transferredAt, id],
      ))[0];
      await platformAudit(sql, user.id, 'allocation.transferred', id, { reference: body.reference, transferredAt: body.transferredAt });
      return after;
    });
    return reply.header('Cache-Control', 'no-store').send(row);
  });
  app.post('/v1/platform/allocations/:id/reconcile', async (request, reply) => {
    const user = await admin(request), id = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({ version: z.number().int().positive() }).strict().parse(request.body);
    const row = await db.tx(async (sql) => {
      const before = requireValue((await sql.query<{ version: number; status: string }>('SELECT * FROM revenue_allocations WHERE id=$1 FOR UPDATE', [id]))[0]);
      if (before.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona actualizó este reparto; vuelve a cargarlo');
      if (before.status !== 'TRANSFERRED') throw new HttpError(409, 'TRANSFER_REQUIRED', 'Anota primero la transferencia');
      const after = (await sql.query("UPDATE revenue_allocations SET status='RECONCILED',version=version+1 WHERE id=$1 RETURNING id,status,version", [id]))[0];
      await platformAudit(sql, user.id, 'allocation.reconciled', id);
      return after;
    });
    return reply.header('Cache-Control', 'no-store').send(row);
  });
}
