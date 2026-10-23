import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';

test('condiciones comerciales de licencia, concurrencia e historial aislado', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }),
    app = await buildApp(db), adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query(
    "INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [tokenHash(adminToken), adminId],
  ));
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: object, token = adminToken) =>
    app.inject({ method, url, payload: body, headers: { authorization: 'Bearer ' + token } });
  const terms = {
    status: 'ACTIVE', expiresAt: new Date(Date.now() + 86400000).toISOString(),
    maxBranches: 3, maxEmployees: 8, modules: ['operations', 'employees'],
    commercial: { planName: 'Contrato acordado', billingCycle: 'MONTHLY', priceMinor: 129900, currency: 'DOP' },
  };
  const email = randomUUID() + '@example.test', password = 'Contraseña de licencia para prueba 2026';
  let tenantId = '', ownerToken = '';
  const path = () => '/v1/platform/tenants/' + tenantId + '/license';
  await t.test('la invitación conserva plan, precio y período; el dueño no los sustituye', async () => {
    const issued = await call('POST', '/v1/platform/invitations', {
      email, license: terms, reason: 'Contrato comercial autorizado para prueba',
    });
    assert.equal(issued.statusCode, 201, issued.body);
    const body = { email, password, businessName: 'Licencia comercial', ownerName: 'Propietario',
      invitationCode: issued.json().invitationCode };
    assert.equal((await call('POST', '/v1/auth/register', { ...body, commercial: { priceMinor: 0 } })).statusCode, 400);
    const registered = await call('POST', '/v1/auth/register', body);
    assert.equal(registered.statusCode, 201, registered.body);
    tenantId = registered.json().tenantId;
    const login = await call('POST', '/v1/auth/login', { email, password });
    assert.equal(login.statusCode, 200, login.body);
    ownerToken = login.json().token;
    const license = (await call('GET', '/v1/tenant', undefined, ownerToken)).json().license;
    assert.equal(license.plan_name, terms.commercial.planName);
    assert.equal(license.billing_cycle, 'MONTHLY');
    assert.equal(license.price_minor, 129900);
    assert.equal(license.currency, 'DOP');
    assert.equal(license.version, 1);
  });
  await t.test('los importes inválidos y las escrituras sin versión no alteran el contrato', async () => {
    for (const commercial of [
      { ...terms.commercial, priceMinor: -1 }, { ...terms.commercial, priceMinor: 1.5 },
      { ...terms.commercial, priceMinor: 1000000000 }, { ...terms.commercial, currency: 'EUR' },
      { ...terms.commercial, planName: ' ' }, { ...terms.commercial, billingCycle: 'WEEKLY' },
    ]) {
      assert.equal((await call('PATCH', path(), { ...terms, commercial, version: 1, reason: 'Cambio inválido de condiciones' })).statusCode, 400);
      assert.equal((await call('POST', '/v1/platform/invitations', {
        email: randomUUID() + '@example.test', license: { ...terms, commercial }, reason: 'Condiciones inválidas de invitación',
      })).statusCode, 400);
    }
    assert.equal((await call('PATCH', path(), { ...terms, reason: 'Versión omitida por un cliente antiguo' })).statusCode, 400);
    const license = (await db.tx((sql) => sql.query('SELECT * FROM licenses'), tenantId))[0]!;
    assert.equal(license.version, 1);
    assert.equal(license.price_minor, 129900);
    assert.equal((await call('GET', path() + '/history', undefined, ownerToken)).statusCode, 403);
    assert.equal((await call('PATCH', path(), { ...terms, version: 1, reason: 'Sin privilegios globales' }, ownerToken)).statusCode, 403);
  });
  await t.test('una invitación anterior sigue vigente sin presumir precio ni período', async () => {
    const address = randomUUID() + '@example.test', token = newToken(),
      { commercial: _, ...legacy } = terms;
    await db.tx((sql) => sql.query(
      "INSERT INTO access_invitations(id,purpose,email,token_hash,license_terms,issued_by,expires_at) VALUES($1,'BUSINESS',$2,$3,$4,$5,now()+interval '1 hour')",
      [randomUUID(), address, tokenHash(token), JSON.stringify(legacy), adminId],
    ));
    const result = await call('POST', '/v1/auth/register', {
      email: address, password, businessName: 'Contrato previo', ownerName: 'Propietario', invitationCode: token,
    });
    assert.equal(result.statusCode, 201, result.body);
    const license = (await db.tx((sql) => sql.query('SELECT * FROM licenses'), result.json().tenantId))[0]!;
    assert.equal(license.plan_name, 'Personalizado');
    assert.equal(license.price_minor, null);
    assert.equal(license.billing_cycle, 'CUSTOM');
    assert.equal(license.status, 'ACTIVE');
    assert.ok(license.approved_at);
  });
  await t.test('dos cambios concurrentes solo aprueban una versión y auditan sus valores', async () => {
    const { commercial: _, ...base } = terms;
    const existing = await call('PATCH', path(), { ...base, version: 1, reason: 'Renovación conservando condiciones acordadas' });
    assert.equal(existing.statusCode, 200, existing.body);
    assert.equal(existing.json().price_minor, 129900, 'Omitir commercial preserva el contrato');
    const results = await Promise.all([149900, 159900].map((priceMinor) => call('PATCH', path(), {
      ...terms, commercial: { ...terms.commercial, billingCycle: 'ANNUAL', currency: 'USD', priceMinor },
      version: 2, reason: 'Actualización comercial concurrente autorizada',
    })));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal(results.find((r) => r.statusCode === 409)!.json().error, 'STALE_VERSION');
    const accepted = results.find((r) => r.statusCode === 200)!.json();
    assert.equal(accepted.version, 3);
    const history = await call('GET', path() + '/history');
    assert.equal(history.statusCode, 200, history.body);
    assert.equal(history.headers['cache-control'], 'no-store');
    const updates = history.json().items.filter((event: { action: string }) => event.action === 'license.updated');
    assert.equal(updates.length, 2, 'El intento rechazado no agrega una aprobación');
    const event = updates.find((e: { details: { after: { version: number } } }) => e.details.after.version === 3);
    assert.equal(event.actor_id, adminId);
    assert.equal(event.details.before.price_minor, 129900);
    assert.equal(event.details.after.price_minor, accepted.price_minor);
    assert.equal(event.details.after.currency, 'USD');
    assert.ok(event.details.reason);
    assert.ok(!history.body.includes('password_hash'));
    assert.ok(!history.body.includes('token_hash'));
  });
  await t.test('el historial pagina por fecha e ID y rechaza cursores ajenos al negocio', async () => {
    const other = randomUUID(), foreignEvent = randomUUID();
    await db.tx(async (sql) => {
      await sql.query("INSERT INTO tenants(id,name) VALUES($1,'Otro negocio')", [other]);
      await sql.query("INSERT INTO licenses(tenant_id,status,expires_at) VALUES($1,'SUSPENDED',now())", [other]);
      await sql.query("INSERT INTO audit_events(id,tenant_id,actor_id,action,details) VALUES($1,$2,$3,'license.updated','{}')", [foreignEvent, other, adminId]);
    }, other);
    let cursor: string | null = null;
    const seen: string[] = [];
    do {
      const response = await call('GET', path() + '/history?limit=1' + (cursor ? '&cursor=' + cursor : ''));
      assert.equal(response.statusCode, 200, response.body);
      const page = response.json();
      seen.push(...page.items.map((e: { id: string }) => e.id));
      cursor = page.nextCursor;
      assert.equal(Boolean(cursor), page.hasMore);
    } while (cursor);
    assert.equal(seen.length, 3);
    assert.equal(new Set(seen).size, seen.length);
    assert.ok(!seen.includes(foreignEvent));
    assert.equal((await call('GET', path() + '/history?cursor=' + foreignEvent)).statusCode, 404);
    assert.equal((await call('GET', path() + '/history?limit=51')).statusCode, 400);
    assert.equal((await call('GET', '/v1/platform/tenants/' + randomUUID() + '/license/history')).statusCode, 404);
    // También con fechas idénticas se conserva el desempate por ID.
    const ids = [randomUUID(), randomUUID()];
    await db.tx(async (sql) => {
      for (const id of ids) await sql.query(
        "INSERT INTO audit_events(id,tenant_id,actor_id,action,created_at) VALUES($1,$2,$3,'license.updated','2020-01-01T00:00:00Z')", [id, tenantId, adminId],
      );
    }, tenantId);
    const page = (await call('GET', path() + '/history?limit=1&cursor=' + ids.sort().reverse()[0])).json();
    assert.equal(page.items[0].id, ids[1]);
  });
  await t.test('suspender preserva precio e historial y sigue bloqueando operaciones', async () => {
    const { commercial: _, ...base } = terms;
    const response = await call('PATCH', path(), { ...base, status: 'SUSPENDED', version: 3, reason: 'Suspensión autorizada con conservación del contrato' });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().currency, 'USD');
    assert.equal(response.json().billing_cycle, 'ANNUAL');
    assert.equal((await call('GET', '/v1/tenant', undefined, ownerToken)).json().license.readOnly, true);
    assert.equal((await call('POST', '/v1/customers', { name: 'Bloqueado' }, ownerToken)).json().error, 'LICENSE_READ_ONLY');
    assert.equal((await call('GET', path() + '/history')).statusCode, 200);
  });
});
