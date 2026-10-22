import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { readFile } from 'node:fs/promises';

export interface Sql {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T[]>;
}
export interface Database {
  tx<T>(work: (sql: Sql) => Promise<T>, tenantId?: string): Promise<T>;
  close(): Promise<void>;
}
const migration = () => readFile(new URL('../migrations/001_platform.sql', import.meta.url), 'utf8');
const runtimeGrants = () => readFile(new URL('../sql/runtime-grants.sql', import.meta.url), 'utf8');
// Compilación conserva la misma relación con migrations (copiada por build).
export async function migratePostgres(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('cashwash:migrations'))");
    const exists = await client.query("SELECT to_regclass('public.schema_migrations') AS name");
    if (!exists.rows[0].name) await client.query(await migration());
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { await client.end(); }
}
export async function connectDatabase(options: { url?: string; dataDir?: string; production?: boolean } = {}): Promise<Database> {
  if (options.production && !options.url) throw new Error('DATABASE_URL es obligatoria en producción');
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 10, connectionTimeoutMillis: 10000 });
    try {
      const role = await pool.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
      if (role.rows[0].rolsuper || role.rows[0].rolbypassrls) throw new Error('Usar un rol de runtime sin SUPERUSER ni BYPASSRLS');
      const schema = await pool.query('SELECT version FROM schema_migrations WHERE version = 1');
      if (schema.rowCount !== 1) throw new Error('Aplicar la migración de plataforma antes de arrancar');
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
  const embedded = new PGlite(options.dataDir);
  await embedded.waitReady;
  const exists = await embedded.query<{ name: string | null }>("SELECT to_regclass('public.schema_migrations') AS name");
  if (!exists.rows[0]?.name) {
    await embedded.transaction(async (t) => {
      await t.exec(await migration());
      await t.exec(await runtimeGrants());
    });
  }
  return {
    tx: (work, tenantId) => embedded.transaction(async (t) => {
      await t.exec('SET LOCAL ROLE cashwash_runtime');
      if (tenantId) await t.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      return work({ async query<T extends Record<string, unknown>>(sql: string, values?: unknown[]) { return (await t.query<T>(sql, values)).rows; } });
    }),
    close: () => embedded.close(),
  };
}
