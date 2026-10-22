import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { connectDatabase } from '../apps/api/src/database.js';

test('actualiza una base 0.1 existente, preserva datos y roles personalizados, admite reinicio', async () => {
  const path = await mkdtemp(join(tmpdir(), 'cashwash-upgrade-'));
  const tenant = randomUUID(), role = randomUUID(), custom = randomUUID();
  try {
    const legacy = new PGlite(path); await legacy.waitReady;
    await legacy.exec(await readFile('apps/api/migrations/001_platform.sql', 'utf8'));
    await legacy.query('INSERT INTO tenants(id,name) VALUES ($1,$2)', [tenant, 'Negocio existente']);
    await legacy.query('INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)', [role, tenant, 'OWNER', '["tenant.read"]']);
    await legacy.query('INSERT INTO roles(id,tenant_id,name,permissions) VALUES ($1,$2,$3,$4)', [custom, tenant, 'Rol personalizado', '["tenant.read"]']);
    await legacy.query('INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES ($1,$2,$3,$4,$5,$6)', [randomUUID(), 'legacy@example.test', 'unused-test-hash', tenant, role, 'Propietario existente']);
    await legacy.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connectDatabase({ dataDir: path });
      try {
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM tenants'), tenant))[0]!.name, 'Negocio existente');
        const rows = await db.tx((sql) => sql.query<{ id: string; permissions: string[] }>('SELECT id,permissions FROM roles'), tenant);
        const grants = rows.find((r) => r.id === role)!.permissions;
        assert.ok(grants.includes('orders.create')); assert.equal(new Set(grants).size, grants.length);
        assert.deepEqual(rows.find((r) => r.id === custom)!.permissions, ['tenant.read']);
        assert.deepEqual((await db.tx((sql) => sql.query('SELECT version FROM schema_migrations ORDER BY version'))).map((v) => v.version), [1, 2]);
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM wash_orders'))).length, 0);
      } finally { await db.close(); }
    }
  } finally { await rm(path, { recursive: true, force: true }); }
});
