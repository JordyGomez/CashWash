import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { connectDatabase } from '../apps/api/src/database.js';
import { buildApp } from '../apps/api/src/app.js';
import { builtInRoles } from '../packages/shared/src/modules.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

test('upgrade 0.7 conserva ubicaciones, concurrencia heredada e idempotencia de recepción', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cashwash-bay-upgrade-'));
  const tenant = randomUUID(), branch = randomUUID(), branch2 = randomUUID(), role = randomUUID(), owner = randomUUID(), service = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], vehicle = randomUUID(), key = randomUUID(), token = newToken();
  const body = { branchId: branch, vehicleId: vehicle, serviceIds: [service], assignedUserId: null, bay: 'Bahía anterior', notes: 'Visita existente', priority: false };
  const hash = createHash('sha256').update(JSON.stringify({ ...body, serviceIds: [service], actorId: owner })).digest('hex');
  try {
    const legacy = new PGlite(folder); await legacy.waitReady;
    for (const file of ['001_platform.sql', '002_wash_operations.sql', '003_cash_payments.sql', '004_controlled_access.sql', '005_license_commercial_terms.sql'])
      await legacy.exec(await readFile('apps/api/migrations/' + file, 'utf8'));
    await legacy.query('INSERT INTO schema_migrations(version) VALUES(2),(3),(4),(5) ON CONFLICT DO NOTHING');
    await legacy.query("INSERT INTO tenants(id,name) VALUES($1,'Negocio existente')", [tenant]);
    for (const id of [branch, branch2]) await legacy.query("INSERT INTO branches(id,tenant_id,name) VALUES($1,$2,'Sucursal existente')", [id, tenant]);
    await legacy.query("INSERT INTO roles(id,tenant_id,name,permissions,system_role) VALUES($1,$2,'OWNER',$3,true)", [role, tenant, JSON.stringify(builtInRoles.OWNER)]);
    await legacy.query("INSERT INTO auth_users(id,email,password_hash,tenant_id,role_id,display_name) VALUES($1,$2,'fixture-unusable',$3,$4,'Dueño existente')", [owner, randomUUID() + '@example.test', tenant, role]);
    await legacy.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(token), owner]);
    await legacy.query("INSERT INTO licenses(tenant_id,status,expires_at,approved_at) VALUES($1,'ACTIVE',now()+interval '1 day',now())", [tenant]);
    await legacy.query("INSERT INTO services(id,tenant_id,branch_id,name,duration_minutes) VALUES($1,$2,$3,'Servicio histórico',20)", [service, tenant, branch]);
    for (const [index, id] of ids.entries()) {
      const car = index === 0 ? vehicle : randomUUID();
      await legacy.query("INSERT INTO vehicles(id,tenant_id,category) VALUES($1,$2,'SEDAN')", [car, tenant]);
      await legacy.query(`INSERT INTO wash_orders(id,tenant_id,branch_id,vehicle_id,state,bay,notes,total_minor,idempotency_key,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,35000,$8,$9)`, [id, tenant, index === 3 ? branch2 : branch, car,
        index < 2 ? 'RECEIVED' : 'DELIVERED', index === 2 ? 'BAHÍA ANTERIOR' : 'Bahía anterior',
        index === 0 ? body.notes : '', index === 0 ? key : randomUUID(), index === 0 ? hash : 'legacy-hash']);
    }
    await legacy.query("INSERT INTO wash_order_lines(id,tenant_id,order_id,service_id,name,duration_minutes,amount_minor) VALUES($1,$2,$3,$4,'Servicio histórico',20,35000)", [randomUUID(), tenant, ids[0], service]);
    await legacy.query("INSERT INTO wash_order_history(id,tenant_id,order_id,branch_id,actor_id,event_type,new_state,order_version,elapsed_seconds) VALUES($1,$2,$3,$4,$5,'CREATED','RECEIVED',1,0)", [randomUUID(), tenant, ids[0], branch, owner]);
    const before = (await legacy.query<Record<string, unknown>>('SELECT * FROM wash_orders ORDER BY id')).rows;
    await legacy.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connectDatabase({ dataDir: folder });
      const app = await buildApp(db);
      try {
        const after = await db.tx((sql) => sql.query('SELECT * FROM wash_orders ORDER BY id'), tenant);
        assert.equal(after.length, 4);
        for (const [index, row] of before.entries()) for (const [field, value] of Object.entries(row)) assert.deepEqual(after[index]![field], value, field);
        const bays = await db.tx((sql) => sql.query('SELECT * FROM wash_bays'), tenant);
        assert.equal(bays.length, 2);
        assert.equal(bays.find((bay) => bay.branch_id === branch)!.capacity, 2);
        assert.equal(bays.find((bay) => bay.branch_id === branch2)!.capacity, 1);
        assert.ok(after.every((order) => order.bay_id));
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM wash_bays'))).length, 0);
        const replay = await app.inject({ method: 'POST', url: '/v1/orders', payload: body, headers: { authorization: 'Bearer ' + token, 'idempotency-key': key } });
        assert.equal(replay.statusCode, 200, replay.body);
        assert.equal(replay.headers['idempotent-replayed'], 'true');
        assert.equal(replay.json().request_hash, undefined);
        assert.equal(replay.json().bay, body.bay);
        assert.equal(replay.json().total_minor, 35000);
        assert.equal((await db.tx((sql) => sql.query('SELECT id FROM wash_order_history'), tenant)).length, 1);
        assert.equal((await db.tx((sql) => sql.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='wash_orders'::regclass")))[0]!.relforcerowsecurity, true);
      } finally { await app.close(); await db.close(); }
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});
