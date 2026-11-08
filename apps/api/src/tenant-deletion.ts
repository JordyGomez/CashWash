import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Audit } from './context.js';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { platformAdmin, platformAudit, type CurrentUser } from './platform-auth.js';

// Eliminación de empresas con archivo permanente. Nunca se borran filas:
// 1. se copia todo lo que pertenece a la empresa en tenant_deletions (inmutable) con su SHA-256;
// 2. se desactivan sus cuentas (el correo queda libre), se cierran sesiones e invitaciones;
// 3. la licencia pasa a CANCELLED y la empresa queda marcada y congelada por la base de datos;
// 4. la eliminación queda en la auditoría de la empresa y en la de plataforma.

/** Tablas con tenant_id protegidas por RLS: se leen dentro del contexto de la empresa. */
const tenantTables = [
  'tenants', 'branches', 'roles', 'licenses', 'tenant_modules', 'audit_events',
  'customers', 'vehicles', 'services', 'service_prices', 'wash_workflows', 'wash_bays',
  'wash_orders', 'wash_order_lines', 'wash_order_history',
  'cash_registers', 'cash_sessions', 'internal_sales', 'payment_receipts', 'payment_refunds', 'cash_movements',
  'subscription_payments', 'fiscal_profiles', 'fiscal_sequences', 'fiscal_documents',
  'payment_terminals', 'terminal_payment_intents',
] as const;
/** Tablas de plataforma con datos de la empresa; se excluyen hashes y secretos. */
const platformQueries: Record<string, string> = {
  auth_users: 'SELECT id,email,tenant_id,role_id,branch_id,display_name,must_change_password,active FROM auth_users WHERE tenant_id=$1',
  access_invitations: 'SELECT id,purpose,email,license_terms,issued_by,created_at,expires_at,consumed_at,revoked_at,tenant_id,user_id FROM access_invitations WHERE tenant_id=$1',
  payment_reminders: 'SELECT * FROM payment_reminders WHERE tenant_id=$1',
  revenue_allocations: 'SELECT * FROM revenue_allocations WHERE tenant_id=$1',
};

async function snapshotOf(sql: Sql, tenantId: string) {
  const tables: Record<string, unknown[]> = {};
  // El orden por id hace que la copia sea reproducible.
  for (const table of tenantTables) tables[table] = await sql.query(`SELECT * FROM ${table} ORDER BY 1`);
  for (const [table, query] of Object.entries(platformQueries)) tables[table] = await sql.query(query + ' ORDER BY id', [tenantId]);
  const counts = Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]));
  const snapshot = { format: 'cashwash-tenant-archive/1', tenantId, capturedAt: new Date().toISOString(), tables };
  return { snapshot: JSON.stringify(snapshot), counts };
}

export function registerTenantDeletion(app: FastifyInstance, db: Database, currentUser: CurrentUser, audit: Audit) {
  const admin = platformAdmin(currentUser);

  app.post('/v1/platform/tenants/:id/delete', async (request, reply) => {
    const user = await admin(request), tenantId = z.uuid().parse((request.params as { id: string }).id);
    const body = z.object({
      // Se escribe el nombre exacto de la empresa para confirmar: evita borrar la equivocada.
      confirmName: z.string().trim().min(1).max(120),
      reason: z.string().trim().min(10).max(500),
    }).strict().parse(request.body);
    const result = await db.tx(async (sql) => {
      const tenant = requireValue((await sql.query<{ name: string; deleted_at: string | null }>('SELECT name,deleted_at FROM tenants FOR UPDATE'))[0]);
      if (tenant.deleted_at) throw new HttpError(409, 'TENANT_DELETED', 'La empresa ya fue eliminada');
      if (tenant.name.trim() !== body.confirmName) throw new HttpError(400, 'CONFIRMATION_MISMATCH', 'Escribe el nombre exacto de la empresa para confirmar');
      await sql.query('SELECT tenant_id FROM licenses FOR UPDATE');
      // 1. Copia permanente, tomada antes de cambiar nada.
      const archive = await snapshotOf(sql, tenantId);
      const deletionId = randomUUID();
      // La huella se calcula en la base sobre el JSON guardado: se puede verificar en cualquier
      // momento con encode(sha256(snapshot::text::bytea),'hex') = snapshot_sha256.
      const sha256 = (await sql.query<{ snapshot_sha256: string }>(
        `INSERT INTO tenant_deletions(id,tenant_id,tenant_name,deleted_by,reason,row_counts,snapshot,snapshot_sha256)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,encode(sha256(($7::jsonb)::text::bytea),'hex')) RETURNING snapshot_sha256`,
        [deletionId, tenantId, tenant.name, user.id, body.reason, JSON.stringify(archive.counts), archive.snapshot],
      ))[0]!.snapshot_sha256;
      const archived = { ...archive, sha256 };
      // 2. Cuentas: sin acceso y con el correo liberado; el correo original queda en el archivo.
      const accounts = await sql.query<{ id: string }>('SELECT id FROM auth_users WHERE tenant_id=$1 FOR UPDATE', [tenantId]);
      for (const account of accounts) {
        await sql.query('UPDATE auth_users SET active=false,email=$1 WHERE id=$2', ['eliminado.' + account.id + '@cashwash.invalid', account.id]);
        await sql.query('DELETE FROM auth_sessions WHERE user_id=$1', [account.id]);
      }
      await sql.query('UPDATE access_invitations SET revoked_at=now() WHERE tenant_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL', [tenantId]);
      await sql.query(
        "UPDATE payment_reminders SET status='CANCELLED',status_reason='Empresa eliminada',locked_until=NULL,updated_at=now() WHERE tenant_id=$1 AND status IN ('PENDING','SENDING')",
        [tenantId],
      );
      // 3. Licencia cancelada y empresa congelada (después de esto la base rechaza cambios).
      const before = (await sql.query('SELECT * FROM licenses'))[0];
      const after = (await sql.query(
        "UPDATE licenses SET status='CANCELLED',payment_reminders=false,next_payment_at=NULL,updated_at=now(),version=version+1 RETURNING *",
      ))[0];
      await audit(sql, { id: user.id, tenant_id: tenantId }, 'license.updated', tenantId, { reason: 'Empresa eliminada: ' + body.reason, before, after });
      await audit(sql, { id: user.id, tenant_id: tenantId }, 'tenant.deleted', tenantId, {
        reason: body.reason, deletionId, snapshotSha256: archived.sha256, rowCounts: archived.counts,
      });
      await sql.query('UPDATE tenants SET deleted_at=now(),deleted_by=$1 WHERE id=$2', [user.id, tenantId]);
      // 4. Registro de plataforma.
      await platformAudit(sql, user.id, 'tenant.deleted', tenantId, {
        tenantName: tenant.name, reason: body.reason, deletionId, snapshotSha256: archived.sha256,
        rowCounts: archived.counts, accountsDeactivated: accounts.length,
      });
      return { deletionId, tenantId, tenantName: tenant.name, snapshotSha256: archived.sha256, rowCounts: archived.counts, accountsDeactivated: accounts.length };
    }, tenantId);
    return reply.header('Cache-Control', 'no-store').send(result);
  });

  // Registro de la eliminación y copia completa de los datos (descarga JSON).
  app.get('/v1/platform/tenants/:id/deletion', async (request, reply) => {
    await admin(request);
    const tenantId = z.uuid().parse((request.params as { id: string }).id);
    const query = z.object({ include: z.enum(['snapshot']).optional() }).strict().parse(request.query);
    const row = await db.tx(async (sql) => requireValue((await sql.query(
      `SELECT d.id,d.tenant_id,d.tenant_name,d.deleted_by,u.display_name AS deleted_by_name,d.deleted_at,d.reason,
         d.row_counts,d.snapshot_sha256${query.include ? ',d.snapshot' : ''}
       FROM tenant_deletions d JOIN auth_users u ON u.id=d.deleted_by WHERE d.tenant_id=$1`,
      [tenantId],
    ))[0]));
    return reply.header('Cache-Control', 'no-store').send(row);
  });
  app.get('/v1/platform/deletions', async (request, reply) => {
    await admin(request);
    z.object({}).strict().parse(request.query);
    const rows = await db.tx((sql) => sql.query(
      `SELECT d.id,d.tenant_id,d.tenant_name,u.display_name AS deleted_by_name,d.deleted_at,d.reason,d.row_counts,d.snapshot_sha256
       FROM tenant_deletions d JOIN auth_users u ON u.id=d.deleted_by ORDER BY d.deleted_at DESC,d.id DESC LIMIT 100`,
    ));
    return reply.header('Cache-Control', 'no-store').send(rows);
  });
}
