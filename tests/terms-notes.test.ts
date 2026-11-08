import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { fixtureAdmin } from '../scripts/test-access-fixtures.js';
import { newToken, tokenHash } from '../apps/api/src/security.js';
import { termsVersion } from '../packages/shared/src/legal.js';
import { latestRelease, releases } from '../packages/shared/src/release-notes.js';

test('términos aceptados y registrados; novedades una sola vez y según el rol', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  const adminId = await fixtureAdmin(db), adminToken = newToken();
  t.after(async () => { await app.close(); await db.close(); });
  await db.tx((sql) => sql.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [tokenHash(adminToken), adminId]));
  let ip = 90;
  const call = (method: 'GET' | 'POST', url: string, body?: object, token: string | null = adminToken) =>
    app.inject({ method, url, payload: body, remoteAddress: '10.6.0.' + (ip++ % 250), headers: token ? { authorization: 'Bearer ' + token } : {} });
  const password = 'Contraseña de términos y novedades 2026';
  async function signup(accept: boolean) {
    const email = randomUUID() + '@example.test';
    const res = await call('POST', '/v1/auth/signup', { businessName: 'Términos ' + accept, ownerName: 'Dueño', email, password, ...(accept ? { acceptTerms: true } : {}) }, null);
    assert.equal(res.statusCode, 201, res.body);
    return { tenantId: res.json().tenantId as string, token: (await call('POST', '/v1/auth/login', { email, password }, null)).json().token as string };
  }
  const context = async (token: string) => (await call('GET', '/v1/session/context', undefined, token)).json();

  // Aceptación en el alta: queda registrada con versión y contexto.
  const A = await signup(true);
  assert.equal((await context(A.token)).termsPending, null);
  const rows = await db.tx((sql) => sql.query<{ version: string; context: string }>('SELECT version,context FROM terms_acceptances'), A.tenantId);
  assert.deepEqual(rows, [{ version: termsVersion, context: 'SIGNUP' }]);
  assert.equal((await call('POST', '/v1/auth/signup', { businessName: 'X', ownerName: 'X', email: randomUUID() + '@example.test', password, acceptTerms: false }, null)).statusCode, 400);

  // Sin aceptar: el propietario la tiene pendiente hasta aceptarla dentro del sistema.
  const B = await signup(false);
  assert.deepEqual((await context(B.token)).termsPending, { version: termsVersion });
  assert.equal((await call('POST', '/v1/terms/accept', { version: '2020-01-01' }, B.token)).json().error, 'TERMS_OUTDATED');
  assert.equal((await call('POST', '/v1/terms/accept', { version: termsVersion }, B.token)).statusCode, 204);
  assert.equal((await call('POST', '/v1/terms/accept', { version: termsVersion }, B.token)).statusCode, 204, 'idempotente');
  assert.equal((await context(B.token)).termsPending, null);
  await assert.rejects(db.tx((sql) => sql.query("UPDATE terms_acceptances SET context='IN_APP'"), B.tenantId));
  const overview = (await call('GET', '/v1/platform/tenants/' + B.tenantId + '/overview')).json();
  assert.equal(overview.owners[0].terms_version, termsVersion);

  // Novedades: una cuenta nueva empieza al día; una existente ve lo que no ha visto.
  assert.deepEqual((await context(A.token)).releaseNotes, []);
  const seen = await db.tx((sql) => sql.query<{ release_notes_seen: string }>("SELECT release_notes_seen FROM auth_users WHERE tenant_id=$1 AND release_notes_seen IS NOT NULL", [A.tenantId]));
  assert.equal(seen[0]!.release_notes_seen, latestRelease);
  await db.tx((sql) => sql.query("UPDATE auth_users SET release_notes_seen='0.10.0' WHERE tenant_id=$1", [A.tenantId]));
  const notes = (await context(A.token)).releaseNotes;
  assert.deepEqual(notes.map((r: any) => r.version), releases.filter((r) => r.version !== '0.10.0').map((r) => r.version));
  assert.ok(notes.some((r: any) => r.items.some((i: any) => i.audience === 'owner')), 'el propietario ve todo');
  for (const r of notes) for (const i of r.items) for (const word of ['API', 'migración', 'endpoint', 'esquema', 'bug'])
    assert.ok(!(i.title + ' ' + i.text).includes(word), 'sin lenguaje técnico: ' + word);

  // Un lavador solo ve las novedades para todo el equipo.
  await call('POST', '/v1/platform/tenants/' + A.tenantId + '/trial', { version: 1, days: 7, modules: ['operations', 'employees'], maxBranches: 1, maxEmployees: 5, reason: 'Prueba autorizada para novedades' });
  const washerRole = (await call('GET', '/v1/roles', undefined, A.token)).json().find((r: any) => r.name === 'WASHER');
  const branch = (await call('GET', '/v1/branches', undefined, A.token)).json()[0];
  const washer = (await call('POST', '/v1/employees', { name: 'Lavador', branchId: branch.id, roleId: washerRole.id }, A.token)).json();
  const newPassword = 'Contraseña nueva del lavador 2026';
  const first = (await call('POST', '/v1/auth/login', { email: washer.login, password: washer.initialPassword }, null)).json().token;
  await call('POST', '/v1/auth/password', { currentPassword: washer.initialPassword, newPassword }, first);
  const washerToken = (await call('POST', '/v1/auth/login', { email: washer.login, password: newPassword }, null)).json().token;
  await db.tx((sql) => sql.query("UPDATE auth_users SET release_notes_seen='0.10.0' WHERE email=$1", [washer.login]));
  const washerContext = await context(washerToken);
  assert.equal(washerContext.termsPending, null, 'solo el propietario acepta por la empresa');
  assert.ok(washerContext.releaseNotes.every((r: any) => r.items.every((i: any) => i.audience === 'all')));

  // Marcar como vistas: no vuelven a aparecer y no se puede retroceder.
  assert.equal((await call('POST', '/v1/release-notes/seen', { version: '9.9.9' }, A.token)).statusCode, 400);
  assert.equal((await call('POST', '/v1/release-notes/seen', { version: latestRelease }, A.token)).statusCode, 204);
  assert.deepEqual((await context(A.token)).releaseNotes, []);
  await call('POST', '/v1/release-notes/seen', { version: '0.11.0' }, A.token);
  assert.deepEqual((await context(A.token)).releaseNotes, [], 'no retrocede');

  // La cuenta de soporte no acepta términos ni ve novedades.
  const support = (await call('POST', '/v1/platform/tenants/' + B.tenantId + '/support', { reason: 'Revisión de términos y novedades', minutes: 15 })).json().token;
  const supportContext = await context(support);
  assert.equal(supportContext.termsPending, null);
  assert.deepEqual(supportContext.releaseNotes, []);
  assert.equal((await call('POST', '/v1/terms/accept', { version: termsVersion }, support)).statusCode, 403);
});
