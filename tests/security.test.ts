import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret, hashPassword, checkPassword, newTotpSecret, tokenHash, newToken, totp, validTotpStep } from '../apps/api/src/security.js';
import { connectDatabase } from '../apps/api/src/database.js';

test('Argon2id produce hash verificable y rechaza contraseña distinta', async () => {
  const hash = await hashPassword('Test passphrase only 2026');
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await checkPassword(hash, 'Test passphrase only 2026'), true);
  assert.equal(await checkPassword(hash, 'A different test password'), false);
});
test('TOTP coincide con vector RFC 6238 de SHA1 a 59 segundos', () => {
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');
  const secret = newTotpSecret(), step = Math.floor(Date.now() / 30000);
  assert.equal(validTotpStep(secret, totp(secret, step), -1), step);
  assert.equal(validTotpStep(secret, totp(secret, step), step), null);
});
test('AES-GCM rechaza secretos alterados y claves erróneas', () => {
  const key = randomBytes(32).toString('hex'), encrypted = encryptSecret('test-only-secret', key);
  assert.equal(decryptSecret(encrypted, key), 'test-only-secret');
  assert.throws(() => decryptSecret(encrypted, randomBytes(32).toString('hex')));
  const damaged = Buffer.from(encrypted, 'base64'); damaged[damaged.length - 1]! ^= 1;
  assert.throws(() => decryptSecret(damaged.toString('base64'), key));
  assert.throws(() => encryptSecret('test', 'weak'));
});
test('sesiones usan 256 bits aleatorios y solo persisten el digest', () => {
  const a = newToken(), b = newToken(); assert.notEqual(a, b);
  assert.equal(a.length, 43); assert.equal(tokenHash(a).length, 64); assert.notEqual(tokenHash(a), a);
});
test('producción rechaza almacenamiento embebido', async () => {
  await assert.rejects(connectDatabase({ production: true }), /DATABASE_URL/);
});
