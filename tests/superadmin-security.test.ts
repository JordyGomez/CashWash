import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { hashPassword } from '../apps/api/src/security.js';

// Superadmin con correo y contraseña (sin segundo factor por decisión de los dueños, 0.17) y
// límite de intentos compartido en la base.
test('superadmin con contraseña y límite de intentos compartido', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db, { mfaKey: 'a'.repeat(64) });
  t.after(async () => { await app.close(); await db.close(); });
  const password = 'Clave del superadmin para pruebas 2026';
  const encoded = await hashPassword(password);
  async function admin(legacyStep = -1) {
    const id = randomUUID(), email = randomUUID() + '@example.test';
    // Las cuentas antiguas conservan sus columnas tal cual; el acceso ya no las usa.
    await db.tx((sql) => sql.query(
      'INSERT INTO auth_users(id,email,password_hash,display_name,platform_admin,mfa_secret,mfa_last_step) VALUES ($1,$2,$3,$4,true,$5,$6)',
      [id, email, encoded, 'Superadmin', legacyStep >= 0 ? 'dato-antiguo' : null, legacyStep]));
    return { id, email };
  }
  const login = (body: object, ip = '198.51.100.10') =>
    app.inject({ method: 'POST', url: '/v1/auth/login', payload: body, remoteAddress: ip });

  await t.test('un superadmin entra solo con su contraseña, tenga o no datos antiguos', async () => {
    for (const a of [await admin(0), await admin(-1)]) {
      const ok = await login({ email: a.email, password });
      assert.equal(ok.statusCode, 200, ok.body);
      assert.match(ok.json().token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(ok.headers['cache-control'], 'no-store');
      // Una pantalla abierta antes de 0.17 que aún envíe `code` sigue entrando.
      assert.equal((await login({ email: a.email, password, code: '123456' })).statusCode, 200);
      assert.equal((await login({ email: a.email, password: 'otra cosa' })).json().error, 'INVALID_CREDENTIALS');
    }
    const events = await db.tx((sql) => sql.query("SELECT 1 FROM security_events WHERE event='auth.platform_login'"));
    assert.ok(events.length >= 2);
  });

  await t.test('cinco fallos bloquean la cuenta solo desde esa IP; el acceso correcto limpia el contador', async () => {
    const a = await admin(), attacker = '203.0.113.7', owner = '198.51.100.44';
    for (let i = 0; i < 5; i++)
      assert.equal((await login({ email: a.email, password: 'clave equivocada ' + i }, attacker)).json().error, 'INVALID_CREDENTIALS');
    const blocked = await login({ email: a.email, password }, attacker);
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.json().error, 'TOO_MANY_ATTEMPTS');
    // El atacante no deja fuera a la dueña de la cuenta, que entra desde otra dirección.
    const fromOwner = await login({ email: a.email, password }, owner);
    assert.equal(fromOwner.statusCode, 200, fromOwner.body);
    // El acceso correcto limpió el contador: hacen falta cinco fallos nuevos para bloquear.
    for (let i = 0; i < 5; i++)
      assert.equal((await login({ email: a.email, password: 'otra equivocada ' + i }, owner)).statusCode, 401);
    assert.equal((await login({ email: a.email, password }, owner)).statusCode, 429);
  });

  await t.test('veinte fallos desde una IP la bloquean para cualquier cuenta, incluso inexistente', async () => {
    const ip = '192.0.2.99';
    for (let i = 0; i < 20; i++)
      assert.equal((await login({ email: randomUUID() + '@example.test', password: 'no existe ' + i }, ip)).statusCode, 401);
    const a = await admin();
    assert.equal((await login({ email: a.email, password }, ip)).json().error, 'TOO_MANY_ATTEMPTS');
    assert.equal((await login({ email: a.email, password }, '192.0.2.100')).statusCode, 200, 'otra IP no está afectada');
    const stored = await db.tx((sql) => sql.query<{ n: number }>("SELECT count(*)::int AS n FROM login_failures WHERE client_ip=$1", [ip]));
    assert.equal(stored[0]!.n, 20);
  });

  await t.test('el rol de ejecución puede purgar intentos pero no editarlos', async () => {
    await assert.rejects(db.tx((sql) => sql.query("UPDATE login_failures SET client_ip='0.0.0.0'")));
    await db.tx((sql) => sql.query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'"));
  });
});
