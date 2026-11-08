import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  dgiiEndpoints, documentStatusFromDgii, ecfFileName, formatEncf, parseEncf, securityCode,
  stampUrl, submissionKind, validCedula, validRnc,
} from '../apps/api/src/fiscal.js';
import { daysUntil, nextPayment, reminderStage, splitByShares } from '../apps/api/src/commercial.js';
import { paymentReminderEmail } from '../apps/api/src/email.js';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';
import { testInvitation } from '../scripts/test-access-fixtures.js';

test('e-CF: formato e-NCF, RNC/cédula, código de seguridad, timbre y servicios (Descripción Técnica v1.5)', () => {
  assert.equal(formatEncf(31, 1), 'E310000000001');
  assert.equal(formatEncf(32, 64).length, 13);
  assert.deepEqual(parseEncf('E320000000064'), { type: 32, sequence: 64 });
  assert.equal(parseEncf('E350000000001'), null, 'tipo inexistente');
  assert.equal(parseEncf('B0100000001'), null, 'NCF tradicional no es e-NCF');
  assert.throws(() => formatEncf(31, 0));
  // RNC de ejemplo publicados por la DGII en la descripción técnica.
  assert.equal(validRnc('131880738'), true);
  assert.equal(validRnc('101672919'), true);
  assert.equal(validRnc('131880739'), false);
  assert.equal(validCedula('40200000004'), true);
  assert.equal(validCedula('40200000005'), false);
  assert.equal(securityCode('dcp79qAbC+/='), 'dcp79q');
  assert.equal(ecfFileName('101672919', 'E310000000001'), '101672919E310000000001.xml');
  assert.equal(submissionKind(32, 24_999_999), 'RFCE');
  assert.equal(submissionKind(32, 25_000_000), 'ECF');
  assert.equal(submissionKind(31, 100), 'ECF');
  assert.equal(documentStatusFromDgii(4), 'CONDITIONALLY_ACCEPTED');
  assert.throws(() => documentStatusFromDgii(9));
  const e = dgiiEndpoints('TESTECF');
  assert.equal(e.seed, 'https://ecf.dgii.gov.do/testecf/autenticacion/api/autenticacion/semilla');
  assert.equal(e.submitRfce, 'https://fc.dgii.gov.do/testecf/recepcionfc/api/recepcion/ecf');
  assert.equal(dgiiEndpoints('ECF').submitEcf, 'https://ecf.dgii.gov.do/ecf/recepcion/api/facturaselectronicas');
  const fc = stampUrl('TESTECF', { rncEmisor: '131880738', encf: 'E320000000064', issuedAt: new Date(), signedAt: new Date(), totalMinor: 622509, securityCode: 'uabnyh' });
  assert.equal(fc, 'https://fc.dgii.gov.do/testecf/consultatimbrefc?rncemisor=131880738&encf=E320000000064&montototal=6225.09&codigoseguridad=uabnyh');
  const full = new URL(stampUrl('TESTECF', {
    rncEmisor: '130000001', rncComprador: '130000002', encf: 'E310000000001', totalMinor: 211,
    issuedAt: new Date('2020-10-10T13:00:00Z'), signedAt: new Date('2020-10-10T13:00:00Z'), securityCode: 'dcp79q',
  }));
  assert.equal(full.origin + full.pathname, 'https://ecf.dgii.gov.do/testecf/consultatimbre');
  assert.equal(full.searchParams.get('fechaemision'), '10-10-2020');
  assert.equal(full.searchParams.get('fechafirma'), '10-10-2020 09:00:00');
  assert.equal(full.searchParams.get('montototal'), '2.11');
});

test('reglas comerciales: próxima fecha de pago, etapas del aviso y reparto exacto', () => {
  const base = { approved_at: new Date().toISOString(), price_minor: 1000, currency: 'DOP', billing_cycle: 'MONTHLY', plan_name: 'P' };
  const expires = new Date(Date.now() + 10 * 86400000).toISOString();
  assert.equal(nextPayment({ ...base, status: 'TRIAL', expires_at: expires }), null, 'una prueba no genera cobro');
  assert.equal(nextPayment({ ...base, status: 'ACTIVE', expires_at: expires, approved_at: null }), null);
  assert.equal(nextPayment({ ...base, status: 'ACTIVE', expires_at: expires, price_minor: null }), null, 'sin precio no se inventa un cobro');
  assert.equal(nextPayment({ ...base, status: 'ACTIVE', expires_at: expires })!.source, 'EXPIRY');
  const scheduled = new Date(Date.now() + 3 * 86400000).toISOString();
  assert.equal(nextPayment({ ...base, status: 'ACTIVE', expires_at: expires, next_payment_at: scheduled })!.at.toISOString(), scheduled);
  const noon = Date.UTC(2026, 10, 8, 16);
  assert.equal(daysUntil(new Date(Date.UTC(2026, 10, 9, 3, 30)), noon), 0, '23:30 en Santo Domingo sigue siendo hoy');
  assert.equal(daysUntil(new Date(Date.UTC(2026, 10, 9, 4, 30)), noon), 1);
  assert.equal(reminderStage(new Date(noon + 20 * 86400000), noon), 'none');
  assert.equal(reminderStage(new Date(noon + 5 * 86400000), noon), 'upcoming');
  assert.equal(reminderStage(new Date(noon + 2 * 86400000), noon), 'soon');
  assert.equal(reminderStage(new Date(noon + 3600000), noon), 'due');
  assert.equal(reminderStage(new Date(noon - 2 * 86400000), noon), 'overdue');
  const people = [{ id: 'a', share_bps: 5000 }, { id: 'b', share_bps: 5000 }];
  for (const total of [1, 2, 3, 100001, 129900])
    assert.equal(splitByShares(total, people).reduce((s, p) => s + p.amount, 0), total);
  assert.deepEqual(splitByShares(3, people).map((p) => p.amount), [2, 1]);
  assert.throws(() => splitByShares(10, [{ id: 'a', share_bps: 6000 }]));
});

test('correo de recordatorio: identidad de marca, texto escapado y sin enlaces de pago', () => {
  const mail = paymentReminderEmail({
    companyName: '<b>Lavado & Brillo</b>', dueAt: new Date(Date.UTC(2026, 10, 20, 16)), amountMinor: 129900,
    currency: 'DOP', planName: 'Plan mensual', offsetDays: 7, link: 'https://cashwash.example/?vista=suscripcion',
  });
  assert.equal(mail.subject, 'Tu próxima renovación de CashWash');
  assert.match(mail.html, /&lt;b&gt;Lavado &amp; Brillo&lt;\/b&gt;/);
  assert.doesNotMatch(mail.html, /<b>Lavado/);
  assert.match(mail.html, /LosYordis/);
  assert.match(mail.text, /vence en 7 días, el 20 de noviembre de 2026/);
  assert.match(mail.text, /RD\$|DOP/);
  assert.equal(paymentReminderEmail({ companyName: 'X', dueAt: new Date(), amountMinor: null, currency: 'DOP', planName: 'P', offsetDays: 0, link: 'https://x' }).subject,
    'Tu renovación de CashWash vence hoy');
});

test('terminales: registro por sucursal, sin activación ni cobro hasta certificar, sin PAN', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }), app = await buildApp(db);
  t.after(async () => { await app.close(); await db.close(); });
  const email = randomUUID() + '@example.test', password = 'Contraseña de terminales 2026';
  const { invitationCode } = await testInvitation(db, email);
  const reg = await app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email, password, businessName: 'Terminales', ownerName: 'Dueño', invitationCode } });
  assert.equal(reg.statusCode, 201, reg.body);
  const token = (await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password } })).json().token;
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: 'Bearer ' + token } });
  const branch = (await call('GET', '/v1/branches')).json()[0];
  const created = await call('POST', '/v1/terminals', { branchId: branch.id, provider: 'AZUL', deviceFamily: 'VERIFONE', model: 'MX-915', serialNumber: 'VX-0001', label: 'Caja 1' });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().status, 'PENDING_CERTIFICATION');
  const activate = await call('PATCH', '/v1/terminals/' + created.json().id, { version: 1, label: 'Caja 1', status: 'ACTIVE' });
  assert.equal(activate.json().error, 'TERMINAL_NOT_CERTIFIED');
  const charge = await call('POST', '/v1/terminals/' + created.json().id + '/charge', { amountMinor: 50000 });
  assert.equal(charge.statusCode, 409);
  assert.equal(charge.json().error, 'TERMINAL_ADAPTER_NOT_AVAILABLE');
  const intents = await db.tx((sql) => sql.query('SELECT id FROM terminal_payment_intents'), reg.json().tenantId);
  assert.equal(intents.length, 0, 'no se crean intenciones ni aprobaciones simuladas');
  const duplicate = await call('POST', '/v1/terminals', { branchId: branch.id, provider: 'AZUL', deviceFamily: 'VERIFONE', serialNumber: 'VX-0001', label: 'Otra' });
  assert.equal(duplicate.statusCode, 409);
  // La base rechaza un número de tarjeta completo aunque alguien intente guardarlo.
  const tenantId = reg.json().tenantId as string;
  const ownerId = (await call('GET', '/v1/me')).json().id;
  await assert.rejects(db.tx((sql) => sql.query(
    `INSERT INTO terminal_payment_intents(id,tenant_id,branch_id,terminal_id,kind,amount_minor,idempotency_key,card_last4,created_by)
     VALUES ($1,$2,$3,$4,'SALE',100,$5,'4111111111111111',$6)`,
    [randomUUID(), tenantId, branch.id, created.json().id, randomUUID(), ownerId]), tenantId));
  const readiness = await call('GET', '/v1/fiscal/readiness');
  assert.equal(readiness.statusCode, 200, readiness.body);
  assert.equal(readiness.json().canIssue, false);
  // Un documento fiscal no puede figurar como aceptado sin respuesta registrada de la DGII.
  const seq = randomUUID();
  await db.tx((sql) => sql.query("INSERT INTO fiscal_sequences(id,tenant_id,environment,ecf_type,range_from,range_to,next_number) VALUES ($1,$2,'TESTECF',32,1,100,1)", [seq, tenantId]), tenantId);
  await assert.rejects(db.tx((sql) => sql.query(
    `INSERT INTO fiscal_documents(id,tenant_id,branch_id,sequence_id,environment,ecf_type,encf,status,total_minor,created_by,xml_sha256,signed_at,security_code)
     VALUES ($1,$2,$3,$4,'TESTECF',32,'E320000000001','ACCEPTED',100,$5,$6,now(),'abcdef')`,
    [randomUUID(), tenantId, branch.id, seq, ownerId, 'a'.repeat(64)]), tenantId));
});
