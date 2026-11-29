import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { connectDatabase } from '../apps/api/src/database.js';

test('actualiza 0.5 sin cambiar vigencia, aprobación, módulos ni auditoría de contratos existentes', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cashwash-commercial-upgrade-'));
  const tenant = randomUUID(), admin = randomUUID(), event = randomUUID();
  try {
    const legacy = new PGlite(folder);
    await legacy.waitReady;
    for (const file of ['001_platform.sql', '002_wash_operations.sql', '003_cash_payments.sql', '004_controlled_access.sql'])
      await legacy.exec(await readFile('apps/api/migrations/' + file, 'utf8'));
    await legacy.query('INSERT INTO schema_migrations(version) VALUES(2),(3),(4) ON CONFLICT DO NOTHING');
    await legacy.query("INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret) VALUES($1,$2,'fixture','Operador',true,'fixture')", [admin, randomUUID() + '@example.test']);
    await legacy.query("INSERT INTO tenants(id,name) VALUES($1,'Contrato existente')", [tenant]);
    await legacy.query("INSERT INTO licenses(tenant_id,status,expires_at,grace_until,approved_at,approved_by,max_branches,max_employees,entitled_modules) VALUES($1,'PAST_DUE','2027-01-01T00:00:00Z','2027-01-08T00:00:00Z','2026-01-01T00:00:00Z',$2,4,12,'[\"operations\",\"billing\"]')", [tenant, admin]);
    const before = (await legacy.query<Record<string, unknown>>('SELECT * FROM licenses WHERE tenant_id=$1', [tenant])).rows[0]!;
    await legacy.query("INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES($1,$2,$3,'license.updated',$2,$4)", [event, tenant, admin, JSON.stringify({ after: before, reason: 'Contrato anterior autorizado' })]);
    await legacy.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connectDatabase({ dataDir: folder });
      try {
        const after = (await db.tx((sql) => sql.query('SELECT * FROM licenses'), tenant))[0]!;
        for (const [key, value] of Object.entries(before)) assert.deepEqual(after[key], value, key);
        assert.equal(after.plan_name, 'Personalizado');
        assert.equal(after.billing_cycle, 'CUSTOM');
        assert.equal(after.price_minor, null);
        assert.equal(after.currency, 'DOP');
        assert.equal(after.version, 1);
        const events = await db.tx((sql) => sql.query('SELECT id,details FROM audit_events'), tenant);
        assert.equal(events.length, 1);
        assert.equal(events[0]!.id, event);
        assert.equal((events[0]!.details as { reason: string }).reason, 'Contrato anterior autorizado');
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM licenses'))).length, 0);
      } finally { await db.close(); }
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('actualiza una base 0.1 existente, preserva datos y roles personalizados, admite reinicio', async () => {
  const path = await mkdtemp(join(tmpdir(), 'cashwash-upgrade-'));
  const tenant = randomUUID(),
    role = randomUUID(),
    custom = randomUUID();
  try {
    const legacy = new PGlite(path);
    await legacy.waitReady;
    await legacy.exec(await readFile('apps/api/migrations/001_platform.sql', 'utf8'));
    await legacy.query('INSERT INTO tenants(id,name) VALUES ($1,$2)', [
      tenant,
      'Negocio existente',
    ]);
    await legacy.query(
      'INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)',
      [role, tenant, 'OWNER', '["tenant.read"]'],
    );
    await legacy.query('INSERT INTO roles(id,tenant_id,name,permissions) VALUES ($1,$2,$3,$4)', [
      custom,
      tenant,
      'Rol personalizado',
      '["tenant.read"]',
    ]);
    await legacy.query(
      'INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES ($1,$2,$3,$4,$5,$6)',
      [
        randomUUID(),
        'legacy@example.test',
        'unused-test-hash',
        tenant,
        role,
        'Propietario existente',
      ],
    );
    await legacy.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connectDatabase({ dataDir: path });
      try {
        assert.equal(
          (await db.tx((sql) => sql.query('SELECT * FROM tenants'), tenant))[0]!.name,
          'Negocio existente',
        );
        const rows = await db.tx(
          (sql) =>
            sql.query<{ id: string; permissions: string[] }>('SELECT id,permissions FROM roles'),
          tenant,
        );
        const grants = rows.find((r) => r.id === role)!.permissions;
        assert.ok(grants.includes('orders.create'));
        assert.ok(grants.includes('billing.collect'));
        assert.equal(new Set(grants).size, grants.length);
        assert.deepEqual(rows.find((r) => r.id === custom)!.permissions, ['tenant.read']);
        assert.deepEqual(
          (
            await db.tx((sql) =>
              sql.query('SELECT version FROM schema_migrations ORDER BY version'),
            )
          ).map((v) => v.version),
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
        );
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM wash_orders'))).length, 0);
      } finally {
        await db.close();
      }
    }
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});

test('actualiza 0.3 sin alterar órdenes, roles personalizados ni contratación pagada', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cashwash-financial-upgrade-'));
  const tenant = randomUUID(),
    paidTenant = randomUUID(),
    owner = randomUUID(),
    custom = randomUUID(),
    branch = randomUUID(),
    vehicle = randomUUID(),
    service = randomUUID(),
    order = randomUUID();
  try {
    const legacy = new PGlite(folder);
    await legacy.waitReady;
    await legacy.exec(await readFile('apps/api/migrations/001_platform.sql', 'utf8'));
    await legacy.exec(await readFile('apps/api/migrations/002_wash_operations.sql', 'utf8'));
    await legacy.query('INSERT INTO schema_migrations(version) VALUES (2)');
    for (const company of [tenant, paidTenant]) {
      await legacy.query('INSERT INTO tenants(id,name) VALUES ($1,$2)', [
        company,
        'Negocio anterior',
      ]);
      const role = company === tenant ? owner : randomUUID();
      await legacy.query(
        'INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES ($1,$2,$3,$4,true)',
        [role, company, 'OWNER', '["tenant.read","orders.read"]'],
      );
      await legacy.query(
        'INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES ($1,$2,$3,$4,$5,$6)',
        [
          randomUUID(),
          randomUUID() + '@example.test',
          'unused-test-hash',
          company,
          role,
          'Dueño existente',
        ],
      );
      await legacy.query(
        "INSERT INTO licenses(tenant_id,status,expires_at) VALUES ($1,$2,now()+interval '10 days')",
        [company, company === tenant ? 'TRIAL' : 'ACTIVE'],
      );
      await legacy.query(
        "INSERT INTO tenant_modules(tenant_id,module_key,enabled) VALUES ($1,'billing',false)",
        [company],
      );
    }
    await legacy.query('INSERT INTO roles(id,tenant_id,name,permissions) VALUES ($1,$2,$3,$4)', [
      custom,
      tenant,
      'Personalizado anterior',
      '["orders.read"]',
    ]);
    await legacy.query('INSERT INTO branches(id,tenant_id,name) VALUES ($1,$2,$3)', [
      branch,
      tenant,
      'Sucursal anterior',
    ]);
    await legacy.query("INSERT INTO vehicles(id,tenant_id,category) VALUES ($1,$2,'SEDAN')", [
      vehicle,
      tenant,
    ]);
    await legacy.query(
      'INSERT INTO services(id,tenant_id,branch_id,name,duration_minutes) VALUES ($1,$2,$3,$4,20)',
      [service, tenant, branch, 'Servicio anterior'],
    );
    await legacy.query(
      "INSERT INTO wash_orders(id,tenant_id,branch_id,vehicle_id,state,total_minor,version,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,'RECEIVED',35000,7,$5,'legacy')",
      [order, tenant, branch, vehicle, randomUUID()],
    );
    await legacy.query(
      'INSERT INTO wash_order_lines(id,tenant_id,order_id,service_id,name,duration_minutes,amount_minor) VALUES ($1,$2,$3,$4,$5,20,35000)',
      [randomUUID(), tenant, order, service, 'Precio histórico anterior'],
    );
    await legacy.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connectDatabase({ dataDir: folder });
      try {
        const existing = (
          await db.tx(
            (sql) => sql.query('SELECT version,total_minor FROM wash_orders WHERE id=$1', [order]),
            tenant,
          )
        )[0]!;
        assert.equal(existing.version, 7);
        assert.equal(existing.total_minor, 35000);
        assert.equal(
          (
            await db.tx(
              (sql) => sql.query('SELECT name FROM wash_order_lines WHERE order_id=$1', [order]),
              tenant,
            )
          )[0]!.name,
          'Precio histórico anterior',
        );
        assert.deepEqual(
          (
            await db.tx(
              (sql) => sql.query('SELECT permissions FROM roles WHERE id=$1', [custom]),
              tenant,
            )
          )[0]!.permissions,
          ['orders.read'],
        );
        assert.ok(
          (
            (
              await db.tx(
                (sql) => sql.query('SELECT permissions FROM roles WHERE id=$1', [owner]),
                tenant,
              )
            )[0]!.permissions as string[]
          ).includes('billing.collect'),
        );
        assert.ok(
          (
            (await db.tx((sql) => sql.query('SELECT entitled_modules FROM licenses'), tenant))[0]!
              .entitled_modules as string[]
          ).includes('billing'),
        );
        assert.deepEqual(
          (await db.tx((sql) => sql.query('SELECT entitled_modules FROM licenses'), paidTenant))[0]!
            .entitled_modules,
          ['operations', 'employees'],
        );
        assert.equal(
          (await db.tx((sql) => sql.query('SELECT approved_at FROM licenses'), tenant))[0]!
            .approved_at,
          null,
        );
        assert.ok(
          (await db.tx((sql) => sql.query('SELECT approved_at FROM licenses'), paidTenant))[0]!
            .approved_at,
        );
        assert.equal(
          (
            await db.tx((sql) =>
              sql.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='licenses'::regclass"),
            )
          )[0]!.relforcerowsecurity,
          true,
        );
        assert.equal(
          (
            await db.tx(
              (sql) => sql.query("SELECT enabled FROM tenant_modules WHERE module_key='billing'"),
              tenant,
            )
          )[0]!.enabled,
          false,
        );
        assert.equal(
          (await db.tx((sql) => sql.query('SELECT * FROM payment_receipts'), tenant)).length,
          0,
        );
      } finally {
        await db.close();
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('actualiza 0.4: conserva pruebas concedidas por LosYordis y exige revisión de pruebas automáticas', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cashwash-license-upgrade-'));
  const manual = randomUUID(),
    automatic = randomUUID(),
    admin = randomUUID();
  try {
    const legacy = new PGlite(folder);
    await legacy.waitReady;
    for (const file of ['001_platform.sql', '002_wash_operations.sql', '003_cash_payments.sql'])
      await legacy.exec(await readFile('apps/api/migrations/' + file, 'utf8'));
    await legacy.query(
      'INSERT INTO schema_migrations(version) VALUES(2),(3) ON CONFLICT DO NOTHING',
    );
    await legacy.query(
      "INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret) VALUES($1,$2,'fixture','Operador',true,'fixture')",
      [admin, randomUUID() + '@example.test'],
    );
    for (const id of [manual, automatic]) {
      await legacy.query("INSERT INTO tenants(id,name) VALUES($1,'Negocio anterior')", [id]);
      await legacy.query(
        "INSERT INTO licenses(tenant_id,status,expires_at,max_employees) VALUES($1,'TRIAL',now()+interval '7 days',11)",
        [id],
      );
    }
    await legacy.query(
      "INSERT INTO audit_events(id,tenant_id,actor_id,action,resource_id,details) VALUES($1,$2,$3,'license.updated',$2,'{}')",
      [randomUUID(), manual, admin],
    );
    await legacy.close();
    const db = await connectDatabase({ dataDir: folder });
    try {
      const reviewed = (
        await db.tx((sql) => sql.query('SELECT approved_at,max_employees FROM licenses'), manual)
      )[0]!;
      const unreviewed = (
        await db.tx((sql) => sql.query('SELECT approved_at,max_employees FROM licenses'), automatic)
      )[0]!;
      assert.ok(reviewed.approved_at);
      assert.equal(unreviewed.approved_at, null);
      assert.equal(reviewed.max_employees, 11);
      assert.equal(unreviewed.max_employees, 11);
      assert.equal(
        (await db.tx((sql) => sql.query('SELECT * FROM audit_events'), manual)).length,
        1,
      );
      assert.equal((await db.tx((sql) => sql.query('SELECT * FROM licenses'))).length, 0);
    } finally {
      await db.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
