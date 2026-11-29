import type { FastifyInstance } from 'fastify';
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { z } from 'zod';
import type { Database, Sql } from './database.js';
import { HttpError, requireValue } from './errors.js';
import { daysUntil, nextPayment, type CommercialLicense } from './commercial.js';
import { licenseNoticeEmail, paymentReminderEmail, type EmailProvider } from './email.js';
import { sweepLicenses } from './license-lifecycle.js';
import { licenseAllowsWrites } from './commercial.js';
import { platformAdmin, platformAudit, tenantIds, type CurrentUser } from './platform-auth.js';

// La configuración es una fila única; su evento de auditoría usa un identificador fijo.
const settingsResourceId = '00000000-0000-4000-8000-0000000000a1';
const maxAttempts = 5;
const lease = 5 * 60000;
type Settings = { enabled: boolean; offsets_days: number[]; version: number };
export type JobDeps = { email: EmailProvider; appOrigin: string; now?: () => number };
export type JobSummary = {
  tenants: number; scheduled: number; skipped: number; cancelled: number;
  sent: number; failed: number; retried: number; waitingProvider: number; stale: number; expiredSessions: number; licensesUpdated: number;
};

async function settings(sql: Sql) {
  return requireValue((await sql.query<Settings>('SELECT enabled,offsets_days,version FROM payment_reminder_settings WHERE id'))[0]);
}
/** Destinatario: el propietario activo con un correo real (no identificadores internos). */
export async function ownerEmail(sql: Sql, tenantId: string) {
  return (await sql.query<{ email: string }>(
    `SELECT u.email FROM auth_users u JOIN roles r ON r.id=u.role_id
     WHERE u.tenant_id=$1 AND r.name='OWNER' AND u.active
       AND u.email NOT LIKE '%.cashwash.local' AND u.email NOT LIKE '%@cashwash.invalid'
     ORDER BY u.id LIMIT 1`, [tenantId],
  ))[0]?.email ?? null;
}

/**
 * Programa y cancela avisos de una empresa. Un aviso por anticipación configurada; si el
 * trabajo no corrió a tiempo, solo se programa el más cercano y los anteriores quedan
 * SKIPPED, para no enviar varios correos juntos. La restricción única evita duplicados.
 */
async function scheduleTenant(sql: Sql, tenantId: string, config: Settings, now: number, summary: JobSummary) {
  const license = (await sql.query<CommercialLicense>('SELECT * FROM licenses'))[0];
  if (!license) return;
  const next = nextPayment(license);
  const enabled = config.enabled && license.payment_reminders !== false;
  const cancelled = await sql.query(
    `UPDATE payment_reminders SET status='CANCELLED',status_reason=$2,locked_until=NULL,updated_at=now()
     WHERE tenant_id=$1 AND kind='PAYMENT_DUE' AND status='PENDING' AND ($3::timestamptz IS NULL OR due_at<>$3::timestamptz OR NOT $4::boolean)
     RETURNING id`,
    [tenantId, next ? 'La fecha de pago cambió o ya no aplica' : 'No hay pago próximo', next?.at.toISOString() ?? null, enabled],
  );
  summary.cancelled += cancelled.length;
  if (!next || !enabled) return;
  const timeZone = (await sql.query<{ timezone: string }>('SELECT timezone FROM tenants'))[0]?.timezone ?? 'America/Santo_Domingo';
  const left = daysUntil(next.at, now, timeZone);
  if (left < 0) return;
  // Una anticipación «o» corresponde cuando faltan o días de calendario o menos.
  const crossed = [...new Set(config.offsets_days)].filter((o) => left <= o).sort((a, b) => a - b);
  if (!crossed.length) return;
  const recipient = await ownerEmail(sql, tenantId);
  if (!recipient) return;
  for (const [index, offset] of crossed.entries()) {
    const inserted = await sql.query(
      `INSERT INTO payment_reminders(id,tenant_id,due_at,offset_days,recipient,amount_minor,currency,status,status_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (tenant_id,kind,due_at,offset_days,channel) DO NOTHING RETURNING id`,
      [randomUUID(), tenantId, next.at.toISOString(), offset, recipient, license.price_minor, license.currency,
        index === 0 ? 'PENDING' : 'SKIPPED', index === 0 ? null : 'Reemplazado por un aviso más cercano'],
    );
    if (inserted.length) index === 0 ? summary.scheduled++ : summary.skipped++;
  }
}

async function deliver(db: Database, deps: JobDeps, now: number, summary: JobSummary) {
  const claimed = await db.tx((sql) => sql.query<{ id: string; tenant_id: string; kind: string; details: Record<string, unknown>; due_at: string; offset_days: number; recipient: string; amount_minor: string | null; currency: string; attempts: number }>(
    `UPDATE payment_reminders SET status='SENDING',locked_until=now()+make_interval(secs => $1::int),updated_at=now()
     WHERE id IN (SELECT id FROM payment_reminders
       WHERE (status='PENDING' AND next_attempt_at<=now()) OR (status='SENDING' AND locked_until<now())
       ORDER BY next_attempt_at LIMIT 50 FOR UPDATE SKIP LOCKED)
     RETURNING id,tenant_id,kind,details,due_at,offset_days,recipient,amount_minor,currency,attempts`,
    [lease / 1000],
  ));
  for (const reminder of claimed) {
    const finish = (status: string, fields: Record<string, unknown>) => db.tx((sql) => sql.query(
      `UPDATE payment_reminders SET status=$2,attempts=$3,next_attempt_at=$4,last_error=$5,provider=$6,
         provider_message_id=$7,sent_at=$8,status_reason=$9,locked_until=NULL,updated_at=now() WHERE id=$1 AND status='SENDING'`,
      [reminder.id, status, fields.attempts ?? reminder.attempts, fields.nextAttemptAt ?? new Date(now).toISOString(),
        fields.error ?? null, fields.provider ?? null, fields.messageId ?? null, fields.sentAt ?? null, fields.reason ?? null],
    ));
    if (reminder.kind !== 'PAYMENT_DUE') {
      // Avisos de licencia (vencida o activada): se revalida que sigan siendo ciertos.
      const context = await db.tx(async (sql) => ({
        license: (await sql.query<CommercialLicense & { grace_until: string | null }>('SELECT * FROM licenses'))[0],
        tenant: (await sql.query<{ name: string; timezone: string }>('SELECT name,timezone FROM tenants'))[0],
      }), reminder.tenant_id);
      const active = context.license ? licenseAllowsWrites(context.license, now) : false;
      if (!context.license || !context.tenant || (reminder.kind === 'LICENSE_EXPIRED' ? active : !active)) {
        await db.tx((sql) => sql.query("UPDATE payment_reminders SET status='CANCELLED',status_reason='La situación de la licencia cambió',locked_until=NULL,updated_at=now() WHERE id=$1", [reminder.id]));
        summary.cancelled++;
        continue;
      }
      if (!deps.email.configured) {
        await finish('PENDING', { error: 'EMAIL_PROVIDER_NOT_CONFIGURED', nextAttemptAt: new Date(now + 6 * 3600000).toISOString() });
        summary.waitingProvider++;
        continue;
      }
      const message = licenseNoticeEmail({
        kind: reminder.kind as 'LICENSE_EXPIRED' | 'LICENSE_ACTIVATED' | 'LICENSE_REACTIVATED',
        companyName: context.tenant.name, planName: context.license.plan_name, trial: reminder.details.trial === true,
        expiresAt: new Date(context.license.expires_at), link: deps.appOrigin + '/?vista=suscripcion', timeZone: context.tenant.timezone,
      });
      const sent = await deps.email.send({ to: reminder.recipient, ...message, idempotencyKey: 'cashwash-notice-' + reminder.id });
      const tries = reminder.attempts + 1;
      if (sent.ok) {
        await finish('SENT', { attempts: tries, provider: deps.email.name, messageId: sent.messageId, sentAt: new Date().toISOString() });
        summary.sent++;
      } else if (sent.retryable && tries < maxAttempts) {
        await finish('PENDING', { attempts: tries, provider: deps.email.name, error: sent.error.slice(0, 300), nextAttemptAt: new Date(now + 15 * 60000 * 2 ** (tries - 1)).toISOString() });
        summary.retried++;
      } else {
        await finish('FAILED', { attempts: tries, provider: deps.email.name, error: sent.error.slice(0, 300) });
        summary.failed++;
      }
      continue;
    }
    if (daysUntil(new Date(reminder.due_at), now) < 0) {
      await finish('SKIPPED', { reason: 'La fecha de pago ya pasó' });
      summary.stale++;
      continue;
    }
    // Revalida dentro del contexto de la empresa: si pagó o cambió la fecha, no se envía.
    const context = await db.tx(async (sql) => {
      const license = (await sql.query<CommercialLicense>('SELECT * FROM licenses'))[0];
      const tenant = (await sql.query<{ name: string; timezone: string }>('SELECT name,timezone FROM tenants'))[0];
      return { license, tenant };
    }, reminder.tenant_id);
    const next = context.license ? nextPayment(context.license) : null;
    if (!context.license || !context.tenant || !next || next.at.getTime() !== new Date(reminder.due_at).getTime()) {
      await db.tx((sql) => sql.query(
        "UPDATE payment_reminders SET status='CANCELLED',status_reason='La fecha de pago cambió o ya no aplica',locked_until=NULL,updated_at=now() WHERE id=$1",
        [reminder.id]));
      summary.cancelled++;
      continue;
    }
    if (!deps.email.configured) {
      // Sin proveedor no se finge el envío: queda pendiente y se revisa más tarde.
      await finish('PENDING', { error: 'EMAIL_PROVIDER_NOT_CONFIGURED', nextAttemptAt: new Date(now + 6 * 3600000).toISOString() });
      summary.waitingProvider++;
      continue;
    }
    const message = paymentReminderEmail({
      companyName: context.tenant.name, dueAt: next.at,
      amountMinor: reminder.amount_minor === null ? null : Number(reminder.amount_minor),
      currency: reminder.currency, planName: context.license.plan_name,
      // El texto usa los días que faltan de verdad, aunque el trabajo haya corrido tarde.
      offsetDays: Math.max(0, daysUntil(next.at, now, context.tenant.timezone)),
      link: deps.appOrigin + '/?vista=suscripcion', timeZone: context.tenant.timezone,
    });
    const result = await deps.email.send({ to: reminder.recipient, ...message, idempotencyKey: 'cashwash-reminder-' + reminder.id });
    const attempts = reminder.attempts + 1;
    if (result.ok) {
      await finish('SENT', { attempts, provider: deps.email.name, messageId: result.messageId, sentAt: new Date().toISOString() });
      summary.sent++;
    } else if (result.retryable && attempts < maxAttempts) {
      // Reintentos controlados: 15 min, 30 min, 1 h, 2 h.
      await finish('PENDING', { attempts, provider: deps.email.name, error: result.error.slice(0, 300),
        nextAttemptAt: new Date(now + 15 * 60000 * 2 ** (attempts - 1)).toISOString() });
      summary.retried++;
    } else {
      await finish('FAILED', { attempts, provider: deps.email.name, error: result.error.slice(0, 300) });
      summary.failed++;
    }
  }
}

/** Envía ya los avisos pendientes (por ejemplo, justo después de vencer o activar una licencia). */
export async function deliverPending(db: Database, deps: JobDeps) {
  const summary: JobSummary = { tenants: 0, scheduled: 0, skipped: 0, cancelled: 0, sent: 0, failed: 0, retried: 0, waitingProvider: 0, stale: 0, expiredSessions: 0, licensesUpdated: 0 };
  await deliver(db, deps, deps.now?.() ?? Date.now(), summary);
  return summary;
}

/** Trabajo de mantenimiento: lo ejecuta el servidor (cron de Vercel o intervalo del proceso). */
export async function runMaintenance(db: Database, deps: JobDeps, trigger: 'SCHEDULE' | 'MANUAL', actorId: string | null = null) {
  const now = deps.now?.() ?? Date.now();
  const runId = randomUUID();
  const summary: JobSummary = { tenants: 0, scheduled: 0, skipped: 0, cancelled: 0, sent: 0, failed: 0, retried: 0, waitingProvider: 0, stale: 0, expiredSessions: 0, licensesUpdated: 0 };
  await db.tx((sql) => sql.query("INSERT INTO platform_job_runs(id,job,trigger,triggered_by) VALUES ($1,'maintenance',$2,$3)", [runId, trigger, actorId]));
  try {
    const { config, ids } = await db.tx(async (sql) => ({ config: await settings(sql), ids: await tenantIds(sql) }));
    // Primero se vencen solas las licencias cuya fecha ya pasó (y se encola su correo).
    summary.licensesUpdated = await sweepLicenses(db, ids);
    for (const tenantId of ids) {
      await db.tx((sql) => scheduleTenant(sql, tenantId, config, now, summary), tenantId);
      summary.tenants++;
    }
    await deliver(db, deps, now, summary);
    // Las sesiones vencidas ya no autorizan nada (se comparan con expires_at), pero quedaban
    // para siempre en la tabla. Se purgan un día después de vencer.
    summary.expiredSessions = (await db.tx((sql) => sql.query(
      "DELETE FROM auth_sessions WHERE expires_at < now() - interval '1 day' OR last_seen_at < now() - interval '2 days' RETURNING token_hash"))).length;
    // Contadores de intentos sin actividad ni bloqueo vigente: ya no aportan nada.
    await db.tx((sql) => sql.query("DELETE FROM auth_throttle WHERE updated_at < now() - interval '1 day' AND coalesce(locked_until, now()) <= now()"));
    // Los intentos fallidos solo cuentan 15 minutos; se conservan un día para revisión y se purgan.
    await db.tx((sql) => sql.query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'"));
    await db.tx((sql) => sql.query('UPDATE platform_job_runs SET finished_at=now(),summary=$2 WHERE id=$1', [runId, JSON.stringify(summary)]));
    return { runId, summary };
  } catch (error) {
    await db.tx((sql) => sql.query('UPDATE platform_job_runs SET finished_at=now(),summary=$2,error=$3 WHERE id=$1',
      [runId, JSON.stringify(summary), 'Fallo interno del trabajo programado']));
    throw error;
  }
}

const sameSecret = (given: string, expected: string) => {
  const a = createHash('sha256').update(given).digest(), b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
};

export function registerReminders(app: FastifyInstance, db: Database, currentUser: CurrentUser, deps: JobDeps & { cronSecret?: string }) {
  const admin = platformAdmin(currentUser);
  app.get('/v1/platform/reminders/settings', async (request, reply) => {
    await admin(request);
    const result = await db.tx(async (sql) => ({
      ...(await settings(sql)),
      provider: { name: deps.email.name, configured: deps.email.configured },
      scheduler: { cronConfigured: Boolean(deps.cronSecret) },
      lastRuns: await sql.query('SELECT id,trigger,started_at,finished_at,summary,error FROM platform_job_runs ORDER BY started_at DESC LIMIT 5'),
    }));
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.patch('/v1/platform/reminders/settings', async (request, reply) => {
    const user = await admin(request);
    const body = z.object({
      version: z.number().int().positive(),
      enabled: z.boolean(),
      offsetsDays: z.array(z.number().int().min(0).max(30)).min(1).max(5)
        .refine((v) => new Set(v).size === v.length, 'Las anticipaciones no pueden repetirse'),
      reason: z.string().trim().min(10).max(500),
    }).strict().parse(request.body);
    const row = await db.tx(async (sql) => {
      const before = await settings(sql);
      if (before.version !== body.version) throw new HttpError(409, 'STALE_VERSION', 'Otra persona cambió la configuración; vuelve a cargarla');
      const after = (await sql.query(
        `UPDATE payment_reminder_settings SET enabled=$1,offsets_days=$2,updated_by=$3,updated_at=now(),version=version+1
         WHERE id RETURNING enabled,offsets_days,version`,
        [body.enabled, JSON.stringify([...body.offsetsDays].sort((a, b) => b - a)), user.id],
      ))[0];
      await platformAudit(sql, user.id, 'reminders.settings_updated', settingsResourceId, { reason: body.reason, before, after });
      return after;
    });
    return reply.header('Cache-Control', 'no-store').send(row);
  });
  app.get('/v1/platform/reminders', async (request, reply) => {
    await admin(request);
    const query = z.object({
      status: z.enum(['PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED', 'SKIPPED']).optional(),
      kind: z.enum(['PAYMENT_DUE', 'LICENSE_EXPIRED', 'LICENSE_ACTIVATED', 'LICENSE_REACTIVATED']).optional(),
      tenantId: z.uuid().optional(),
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).strict().parse(request.query);
    const result = await db.tx(async (sql) => {
      if (query.cursor) requireValue((await sql.query('SELECT id FROM payment_reminders WHERE id=$1', [query.cursor]))[0]);
      const rows = await sql.query<{ id: string }>(
        `SELECT id,tenant_id,kind,due_at,offset_days,recipient,amount_minor::float8 AS amount_minor,currency,status,attempts,
           next_attempt_at,last_error,provider,sent_at,status_reason,created_at
         FROM payment_reminders
         WHERE ($1::text IS NULL OR status=$1) AND ($2::uuid IS NULL OR tenant_id=$2)
           AND ($3::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM payment_reminders WHERE id=$3))
           AND ($5::text IS NULL OR kind=$5)
         ORDER BY created_at DESC,id DESC LIMIT $4`,
        [query.status ?? null, query.tenantId ?? null, query.cursor ?? null, query.limit + 1, query.kind ?? null],
      );
      return { items: rows.slice(0, query.limit), hasMore: rows.length > query.limit, nextCursor: rows.length > query.limit ? rows[query.limit - 1]!.id : null };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  app.post('/v1/platform/reminders/run', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await admin(request);
    z.object({}).strict().parse(request.body ?? {});
    const result = await runMaintenance(db, deps, 'MANUAL', user.id);
    await db.tx((sql) => platformAudit(sql, user.id, 'jobs.maintenance_run', result.runId, result.summary));
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  // Ejecución programada. Desactivada (404) si no hay CRON_SECRET: nunca queda abierta.
  app.post('/v1/internal/jobs/maintenance', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (request, reply) => {
    const given = request.headers['x-cashwash-cron'];
    if (!deps.cronSecret || typeof given !== 'string' || !sameSecret(given, deps.cronSecret))
      throw new HttpError(404, 'NOT_FOUND', 'Recurso no disponible');
    const result = await runMaintenance(db, deps, 'SCHEDULE');
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
