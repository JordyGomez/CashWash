import pg from 'pg';
import { readFile } from 'node:fs/promises';

export interface Sql {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T[]>;
}
export interface Database {
  tx<T>(work: (sql: Sql) => Promise<T>, tenantId?: string): Promise<T>;
  close(): Promise<void>;
}
export const schemaVersion = 16;
const migrations = ['001_platform.sql', '002_wash_operations.sql', '003_cash_payments.sql', '004_controlled_access.sql', '005_license_commercial_terms.sql', '006_wash_bays.sql', '007_subscription_payments.sql', '008_platform_commercial.sql', '009_tenant_deletion.sql', '010_support_sessions.sql', '011_terms_release_notes.sql', '012_terms_revision.sql', '013_license_periods.sql', '014_superadmin_mfa_login_throttle.sql', '015_security_hardening.sql', '016_features_support.sql'];
const runtimeGrants = () => readFile(new URL('../sql/runtime-grants.sql', import.meta.url), 'utf8');
async function applyMigrations(sql: Sql, exec: (text: string) => Promise<unknown>) {
  const exists = (await sql.query<{ name: string | null }>("SELECT to_regclass('public.schema_migrations') AS name"))[0]?.name;
  const applied = exists ? await sql.query<{ version: number }>('SELECT version FROM schema_migrations') : [];
  if (applied.some((row) => row.version > schemaVersion)) throw new Error('El esquema es más reciente que esta versión de la API');
  for (let index = 0; index < migrations.length; index++) {
    const version = index + 1;
    if (applied.some((row) => row.version === version)) continue;
    await exec(await readFile(new URL('../migrations/' + migrations[index], import.meta.url), 'utf8'));
    await sql.query('INSERT INTO schema_migrations(version) VALUES ($1) ON CONFLICT DO NOTHING', [version]);
  }
}
// Compilación conserva la misma relación con migrations (copiada por build).
export async function migratePostgres(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'))");
    await applyMigrations({ async query<T extends Record<string, unknown>>(sql: string, values?: unknown[]) { return (await client.query<T>(sql, values)).rows; } }, (text) => client.query(text));
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { await client.end(); }
}
/** En producción la conexión a una base remota debe ir cifrada y con certificado verificado. */
export function requireTls(url: string) {
  const parsed = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname);
  const mode = parsed.searchParams.get('sslmode');
  if (!local && !['require', 'verify-ca', 'verify-full'].includes(mode ?? ''))
    throw new Error('DATABASE_URL remota debe usar sslmode=verify-full (o require) en producción');
}
export async function connectDatabase(options: { url?: string; dataDir?: string; production?: boolean } = {}): Promise<Database> {
  if (options.production && !options.url) throw new Error('DATABASE_URL es obligatoria en producción');
  if (options.url && options.production) requireTls(options.url);
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 10, connectionTimeoutMillis: 10000 });
    try {
      const role = await pool.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
      if (role.rows[0].rolsuper || role.rows[0].rolbypassrls) throw new Error('Usar un rol de runtime sin SUPERUSER ni BYPASSRLS');
      const schema = await pool.query('SELECT max(version)::int AS version FROM schema_migrations');
      if (schema.rows[0]?.version !== schemaVersion) throw new Error('Aplicar las migraciones pendientes antes de arrancar');
      const ownership = await pool.query("SELECT count(*)::int AS owned FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)");
      if (ownership.rows[0].owned > 0) throw new Error('El runtime no puede ser propietario de las tablas; usar otro rol de migración');
    } catch (e) { await pool.end(); throw e; }
    return {
      async tx(work, tenantId) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
          const result = await work({ async query<T extends Record<string, unknown>>(sql: string, values?: unknown[]) { return (await client.query<T>(sql, values)).rows; } });
          await client.query('COMMIT');
          return result;
        } catch (e) { await client.query('ROLLBACK'); throw e; }
        finally { client.release(); }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const embedded = new PGlite(options.dataDir);
  await embedded.waitReady;
  await embedded.transaction(async (t) => {
    await applyMigrations({ async query<T extends Record<string, unknown>>(sql: string, values?: unknown[]) { return (await t.query<T>(sql, values)).rows; } }, (text) => t.exec(text));
    await t.exec(await runtimeGrants());
  });
  return {
    tx: (work, tenantId) => embedded.transaction(async (t) => {
      await t.exec('SET LOCAL ROLE cashwash_runtime');
      if (tenantId) await t.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      return work({ async query<T extends Record<string, unknown>>(sql: string, values?: unknown[]) { return (await t.query<T>(sql, values)).rows; } });
    }),
    close: () => embedded.close(),
  };
}
