import { testInvitation, hire, manualAssignment } from '../scripts/test-access-fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';
import { connectDatabase } from '../apps/api/src/database.js';

test('caja y cobros manuales: saldos, recibos inmutables, concurrencia y aislamiento', async (t) => {
  const db = await connectDatabase({ url: process.env.TEST_DATABASE_URL }),
    app = await buildApp(db);
  t.after(async () => {
    await app.close();
    await db.close();
  });
  let ip = 0;
  const call = (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    token?: string,
    body?: Record<string, unknown>,
    key?: string,
  ) =>
    app.inject({
      method,
      url,
      payload: body,
      remoteAddress: '127.7.' + Math.floor(ip++ / 250) + '.' + (ip % 250),
      headers: {
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      },
    });
  const password = 'Passphrase temporal para pruebas financieras';
  async function company() {
    const email = randomUUID() + '@example.test';
    const invitationCode = (await testInvitation(db, email)).invitationCode;
    const registered = await call('POST', '/v1/auth/register', undefined, {
      invitationCode,
      email,
      password,
      ownerName: 'Dueño temporal',
      businessName: 'Caja de pruebas',
    });
    assert.equal(registered.statusCode, 201, registered.body);
    // Estas pruebas cubren la asignación manual; la automática tiene sus propias pruebas.
    await manualAssignment(db, registered.json().tenantId);
    const logged = await call('POST', '/v1/auth/login', undefined, { email, password });
    return { ...registered.json(), token: logged.json().token as string };
  }
  const a = await company(),
    b = await company();
  const svc = await call('POST', '/v1/services', a.token, {
    branchId: a.branchId,
    name: 'Lavado original',
    durationMinutes: 20,
    prices: [{ category: 'SEDAN', amountMinor: 35000 }],
  });
  assert.equal(svc.statusCode, 201, svc.body);
  const serviceId = svc.json().id;
  async function newOrder(branchId = a.branchId, selectedService = serviceId) {
    const vehicle = await call('POST', '/v1/vehicles', a.token, { category: 'SEDAN' });
    const result = await call(
      'POST',
      '/v1/orders',
      a.token,
      { branchId, vehicleId: vehicle.json().id, serviceIds: [selectedService] },
      randomUUID(),
    );
    assert.equal(result.statusCode, 201, result.body);
    return result.json();
  }
  const first = await newOrder();
  let registerId: string, sessionId: string, paymentId: string;
  let originalKey: string, originalBody: Record<string, unknown>;
  let extraGross = 0;
  const cash = (amountMinor: number, tenderedMinor?: number) => ({
    method: 'CASH',
    amountMinor,
    ...(tenderedMinor !== undefined ? { tenderedMinor } : {}),
  });
  await t.test('módulo opcional, licencia, permisos y referencias estrictas', async () => {
    assert.equal(
      (
        await call('POST', '/v1/cash/registers', a.token, {
          branchId: a.branchId,
          name: 'Principal',
        })
      ).json().error,
      'MODULE_DISABLED',
    );
    assert.equal(
      (await call('PATCH', '/v1/modules/billing', a.token, { enabled: true })).statusCode,
      200,
    );
    const result = await call('POST', '/v1/cash/registers', a.token, {
      branchId: a.branchId,
      name: 'Principal',
    });
    assert.equal(result.statusCode, 201, result.body);
    registerId = result.json().id;
    assert.equal(
      (await call('GET', '/v1/cash/registers?branchId=' + a.branchId, b.token)).statusCode,
      404,
    );
    assert.equal(
      (await call('POST', '/v1/cash/registers', a.token, { branchId: b.branchId, name: 'Ajena' }))
        .statusCode,
      404,
    );
    assert.equal(
      (await call('POST', '/v1/cash/sessions', a.token, { registerId, openingMinor: 10000 }))
        .statusCode,
      400,
    );
    const roles = (await call('GET', '/v1/roles', a.token)).json();
    const washer = roles.find((r: { name: string }) => r.name === 'WASHER');
    const employee = (
      await hire(app, db, a.token, {
        name: 'Lavador',
        roleId: washer.id,
        branchId: a.branchId,
      })
    ).json();
    const login = (
      await call('POST', '/v1/auth/login', undefined, {
        email: employee.login,
        password: employee.initialPassword,
      })
    ).json();
    await call('POST', '/v1/auth/password', login.token, {
      currentPassword: employee.initialPassword,
      newPassword: password,
    });
    const token = (
      await call('POST', '/v1/auth/login', undefined, { email: employee.login, password })
    ).json().token;
    assert.equal((await call('GET', '/v1/billing/orders/' + first.id, token)).statusCode, 403);
    assert.equal(
      (
        await call(
          'POST',
          '/v1/cash/sessions',
          token,
          { registerId, openingMinor: 0 },
          randomUUID(),
        )
      ).statusCode,
      403,
    );
  });
  await t.test('dos aperturas no crean dos turnos y un reintento devuelve el mismo', async () => {
    const key = randomUUID(),
      body = { registerId, openingMinor: 10000 };
    const attempts = await Promise.all([
      call('POST', '/v1/cash/sessions', a.token, body, key),
      call('POST', '/v1/cash/sessions', a.token, body, key),
    ]);
    assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [200, 201]);
    sessionId = attempts[0]!.json().id;
    assert.equal(sessionId, attempts[1]!.json().id);
    assert.equal(
      (await call('POST', '/v1/cash/sessions', a.token, body, randomUUID())).json().error,
      'CASH_ALREADY_OPEN',
    );
    assert.equal(
      (await call('POST', '/v1/cash/sessions', a.token, { ...body, openingMinor: 1 }, key)).json()
        .error,
      'IDEMPOTENCY_CONFLICT',
    );
    assert.equal(
      (await call('PATCH', '/v1/modules/billing', a.token, { enabled: false })).json().error,
      'MODULE_IN_USE',
    );
  });
  await t.test(
    'pago mixto, descuento autorizado, cambio y doble clic generan un solo recibo',
    async () => {
      const key = randomUUID(),
        body = {
          orderId: first.id,
          sessionId,
          discountMinor: 5000,
          discountReason: 'Descuento autorizado por dueño',
          tenders: [
            cash(10000, 20000),
            { method: 'TRANSFER', amountMinor: 20000, reference: 'transferencia-efímera' },
          ],
        };
      originalKey = key;
      originalBody = body;
      const attempts = await Promise.all([
        call('POST', '/v1/billing/payments', a.token, body, key),
        call('POST', '/v1/billing/payments', a.token, body, key),
      ]);
      assert.deepEqual(
        attempts.map((r) => r.statusCode).sort(),
        [200, 201],
        attempts.map((r) => r.body).join('\n'),
      );
      paymentId = attempts[0]!.json().id;
      assert.equal(attempts[1]!.json().id, paymentId);
      const value = attempts[0]!.json();
      assert.equal(value.fiscal, false);
      assert.equal(value.recording, 'MANUAL');
      assert.equal(value.amount_minor, 30000);
      assert.equal(value.sale.total_minor, 30000);
      assert.equal(value.sale.discount_minor, 5000);
      assert.equal(
        value.tenders.find((p: { method: string }) => p.method === 'CASH').changeMinor,
        10000,
      );
      assert.equal('request_hash' in value, false);
      assert.equal(attempts[0]!.headers['cache-control'], 'no-store');
      const account = (await call('GET', '/v1/billing/orders/' + first.id, a.token)).json();
      assert.equal(account.dueMinor, 0);
      assert.equal(account.paymentState, 'PAID');
      assert.equal(account.receipts.length, 1);
      assert.equal(
        (await call('GET', '/v1/cash/sessions/' + sessionId, a.token)).json().expected_minor,
        20000,
        'El cambio y la transferencia no inflan el efectivo',
      );
      assert.equal(
        (
          await call('POST', '/v1/billing/payments', a.token, { ...body, discountMinor: 0 }, key)
        ).json().error,
        'IDEMPOTENCY_CONFLICT',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            a.token,
            { orderId: first.id, sessionId, tenders: [cash(1)] },
            randomUUID(),
          )
        ).json().error,
        'OVERPAYMENT',
      );
    },
  );
  await t.test(
    'recibo conserva comercio, vehículo, líneas y precios aunque cambie el catálogo',
    async () => {
      const before = (await call('GET', '/v1/billing/payments/' + paymentId, a.token)).json();
      await call('PATCH', '/v1/services/' + serviceId, a.token, {
        name: 'Nuevo lavado',
        description: '',
        durationMinutes: 25,
        active: true,
        version: 1,
        prices: [{ category: 'SEDAN', amountMinor: 50000 }],
      });
      const tenant = (await call('GET', '/v1/tenant', a.token)).json().tenant;
      await call('PATCH', '/v1/tenant', a.token, {
        name: 'Nombre nuevo',
        primaryColor: '#0f766e',
        version: tenant.version,
      });
      const after = (await call('GET', '/v1/billing/payments/' + paymentId, a.token)).json();
      assert.deepEqual(after.sale, before.sale);
      assert.equal(after.sale.snapshot.lines[0].name, 'Lavado original');
      assert.equal(after.sale.snapshot.merchant.name, 'Caja de pruebas');
      assert.equal(
        (await call('GET', '/v1/billing/payments/' + paymentId, b.token)).statusCode,
        404,
      );
    },
  );
  await t.test(
    'reembolso es otro evento, no se repite y debe preceder a una cancelación',
    async () => {
      assert.equal(
        (
          await call('PATCH', '/v1/orders/' + first.id + '/state', a.token, {
            state: 'CANCELLED',
            version: 1,
            note: 'Cliente solicita cancelar',
          })
        ).json().error,
        'REFUND_REQUIRED',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments/' + paymentId + '/refund',
            a.token,
            { sessionId, reason: 'Cliente solicita devolución' },
            randomUUID(),
          )
        ).json().error,
        'REFERENCE_REQUIRED',
      );
      const key = randomUUID(),
        body = {
          sessionId,
          reason: 'Cliente solicita devolución',
          reference: 'devolución-manual-efímera',
        };
      const results = await Promise.all([
        call('POST', '/v1/billing/payments/' + paymentId + '/refund', a.token, body, key),
        call('POST', '/v1/billing/payments/' + paymentId + '/refund', a.token, body, key),
      ]);
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 201]);
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments/' + paymentId + '/refund',
            a.token,
            body,
            randomUUID(),
          )
        ).json().error,
        'ALREADY_REFUNDED',
      );
      const account = (await call('GET', '/v1/billing/orders/' + first.id, a.token)).json();
      assert.equal(account.paidMinor, 0);
      assert.equal(account.refundedMinor, 30000);
      assert.equal(account.dueMinor, 30000);
      assert.equal(account.paymentState, 'REFUNDED');
      assert.equal(
        (
          await call('PATCH', '/v1/orders/' + first.id + '/state', a.token, {
            state: 'CANCELLED',
            version: 1,
            note: 'Cancelada después de devolver',
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            a.token,
            { sessionId, orderId: first.id, tenders: [cash(30000)] },
            randomUUID(),
          )
        ).json().error,
        'ORDER_CANCELLED',
      );
    },
  );
  await t.test(
    'abonos requieren permiso y dos pagos concurrentes no sobrepagan la orden',
    async () => {
      const order = await newOrder();
      const partial = await call(
        'POST',
        '/v1/billing/payments',
        a.token,
        { orderId: order.id, sessionId, allowPartial: true, tenders: [cash(10000)] },
        randomUUID(),
      );
      assert.equal(partial.statusCode, 201, partial.body);
      assert.equal(
        (await call('GET', '/v1/billing/orders/' + order.id, a.token)).json().paymentState,
        'PARTIAL',
      );
      const results = await Promise.all([
        call(
          'POST',
          '/v1/billing/payments',
          a.token,
          { orderId: order.id, sessionId, tenders: [cash(40000)] },
          randomUUID(),
        ),
        call(
          'POST',
          '/v1/billing/payments',
          a.token,
          { orderId: order.id, sessionId, tenders: [cash(40000)] },
          randomUUID(),
        ),
      ]);
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
      assert.equal(
        (await call('GET', '/v1/billing/orders/' + order.id, a.token)).json().paidMinor,
        50000,
      );
    },
  );
  await t.test(
    'cajero no autoriza descuentos, abonos, reembolsos o caja de otro operador',
    async () => {
      const role = (await call('GET', '/v1/roles', a.token))
        .json()
        .find((r: { name: string }) => r.name === 'CASHIER');
      const employee = (
        await hire(app, db, a.token, {
          name: 'Cajero de prueba',
          roleId: role.id,
          branchId: a.branchId,
        })
      ).json();
      const login = (
        await call('POST', '/v1/auth/login', undefined, {
          email: employee.login,
          password: employee.initialPassword,
        })
      ).json();
      await call('POST', '/v1/auth/password', login.token, {
        currentPassword: employee.initialPassword,
        newPassword: password,
      });
      const token = (
        await call('POST', '/v1/auth/login', undefined, { email: employee.login, password })
      ).json().token;
      const order = await newOrder();
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            token,
            { orderId: order.id, sessionId, tenders: [cash(50000)] },
            randomUUID(),
          )
        ).json().error,
        'CASH_OPERATOR_REQUIRED',
      );
      const register = (
        await call('POST', '/v1/cash/registers', a.token, {
          branchId: a.branchId,
          name: 'Caja del cajero',
        })
      ).json();
      const own = (
        await call(
          'POST',
          '/v1/cash/sessions',
          token,
          { registerId: register.id, openingMinor: 0 },
          randomUUID(),
        )
      ).json();
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            token,
            {
              orderId: order.id,
              sessionId: own.id,
              discountMinor: 100,
              discountReason: 'No autorizado',
              tenders: [cash(49900)],
            },
            randomUUID(),
          )
        ).json().error,
        'DISCOUNT_FORBIDDEN',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            token,
            { orderId: order.id, sessionId: own.id, allowPartial: true, tenders: [cash(10000)] },
            randomUUID(),
          )
        ).json().error,
        'PARTIAL_FORBIDDEN',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments/' + paymentId + '/refund',
            token,
            { sessionId: own.id, reason: 'No autorizado' },
            randomUUID(),
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + own.id + '/movements',
            token,
            { kind: 'CASH_IN', amountMinor: 1, reason: 'No autorizado' },
            randomUUID(),
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call(
            'GET',
            '/v1/billing/reports?from=2026-01-01T00:00:00Z&until=2026-01-02T00:00:00Z',
            token,
          )
        ).statusCode,
        403,
      );
      const current = (await call('GET', '/v1/cash/sessions/' + own.id, token)).json();
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + own.id + '/close',
            token,
            { countedMinor: 0, version: current.version },
            randomUUID(),
          )
        ).statusCode,
        201,
      );
    },
  );
  await t.test('una cortesía completa genera recibo de importe cero sin inventar movimientos de dinero', async () => {
    const order = await newOrder();
    const before = (await call('GET', '/v1/cash/sessions/' + sessionId, a.token)).json().expected_minor;
    const key = randomUUID(), body = { orderId: order.id, sessionId, discountMinor: 50000, discountReason: 'Cortesía autorizada de prueba', tenders: [] };
    const recorded = await call('POST', '/v1/billing/payments', a.token, body, key);
    assert.equal(recorded.statusCode, 201, recorded.body); assert.equal(recorded.json().amount_minor, 0); assert.equal(recorded.json().sale.total_minor, 0);
    assert.equal((await call('GET', '/v1/cash/sessions/' + sessionId, a.token)).json().expected_minor, before);
    assert.equal((await call('GET', '/v1/billing/orders/' + order.id, a.token)).json().paymentState, 'PAID');
    assert.equal((await call('POST', '/v1/billing/payments', a.token, body, key)).statusCode, 200);
    assert.equal((await call('POST', '/v1/billing/payments/' + recorded.json().id + '/refund', a.token, { sessionId, reason: 'No existe dinero para devolver' }, randomUUID())).json().error, 'NOTHING_TO_REFUND');
  });
  await t.test(
    'entradas/salidas son idempotentes; arqueo detecta cambios y diferencias',
    async () => {
      const key = randomUUID(),
        body = { kind: 'CASH_OUT', amountMinor: 5000, reason: 'Compra menor autorizada' };
      const results = await Promise.all([
        call('POST', '/v1/cash/sessions/' + sessionId + '/movements', a.token, body, key),
        call('POST', '/v1/cash/sessions/' + sessionId + '/movements', a.token, body, key),
      ]);
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 201]);
      const current = (await call('GET', '/v1/cash/sessions/' + sessionId, a.token)).json();
      assert.equal(current.expected_minor, 55000);
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + sessionId + '/movements',
            a.token,
            { ...body, amountMinor: 60000 },
            randomUUID(),
          )
        ).json().error,
        'INSUFFICIENT_CASH',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + sessionId + '/close',
            a.token,
            { countedMinor: 55000, version: current.version - 1 },
            randomUUID(),
          )
        ).json().error,
        'STALE_VERSION',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + sessionId + '/close',
            a.token,
            { countedMinor: 54000, version: current.version },
            randomUUID(),
          )
        ).json().error,
        'REASON_REQUIRED',
      );
      const closeKey = randomUUID(),
        closeBody = {
          countedMinor: 54000,
          version: current.version,
          note: 'Diferencia documentada de prueba',
        };
      const closed = await call(
        'POST',
        '/v1/cash/sessions/' + sessionId + '/close',
        a.token,
        closeBody,
        closeKey,
      );
      assert.equal(closed.statusCode, 201, closed.body);
      assert.equal(closed.json().difference_minor, -1000);
      assert.equal(closed.json().state, 'CLOSED');
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + sessionId + '/close',
            a.token,
            closeBody,
            closeKey,
          )
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + sessionId + '/movements',
            a.token,
            { kind: 'CASH_IN', amountMinor: 1, reason: 'Después de cerrar' },
            randomUUID(),
          )
        ).json().error,
        'CASH_CLOSED',
      );
      assert.equal(
        (await call('PATCH', '/v1/modules/billing', a.token, { enabled: false })).statusCode,
        200,
      );
      assert.equal(
        (await call('GET', '/v1/billing/payments/' + paymentId, a.token)).statusCode,
        200,
        'Desactivar conserva consultas históricas',
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions',
            a.token,
            { registerId, openingMinor: 0 },
            randomUUID(),
          )
        ).json().error,
        'MODULE_DISABLED',
      );
      await call('PATCH', '/v1/modules/billing', a.token, { enabled: true });
    },
  );
  await t.test('reintento tras cerrar caja recupera el recibo y no vuelve a cobrar', async () => {
    const persisted = await db.tx(
      (sql) => sql.query('SELECT * FROM payment_receipts WHERE id=$1', [paymentId]),
      a.tenantId,
    );
    assert.equal(persisted.length, 1);
    const retried = await call('POST', '/v1/billing/payments', a.token, originalBody, originalKey);
    assert.equal(retried.statusCode, 200, retried.body);
    assert.equal(retried.json().id, paymentId);
    const movements = (
      await call('GET', '/v1/cash/sessions/' + sessionId + '/movements?limit=100', a.token)
    ).json();
    assert.equal(
      movements.items.filter(
        (r: { payment_id: string; kind: string }) =>
          r.payment_id === paymentId && r.kind === 'PAYMENT',
      ).length,
      2,
    );
    const current = (await call('GET', '/v1/cash/sessions/' + sessionId, a.token)).json();
    assert.equal(current.expected_minor, 55000);
    assert.equal((await call('GET', '/v1/cash/sessions/' + sessionId, b.token)).statusCode, 404);
  });
  await t.test(
    'cierre y cobro concurrentes se serializan sin alterar una caja cerrada',
    async () => {
      const register = (
        await call('POST', '/v1/cash/registers', a.token, {
          branchId: a.branchId,
          name: 'Concurrencia',
        })
      ).json();
      const opened = (
        await call(
          'POST',
          '/v1/cash/sessions',
          a.token,
          { registerId: register.id, openingMinor: 0 },
          randomUUID(),
        )
      ).json();
      const order = await newOrder();
      const attempts = await Promise.all([
        call(
          'POST',
          '/v1/billing/payments',
          a.token,
          { orderId: order.id, sessionId: opened.id, tenders: [cash(50000)] },
          randomUUID(),
        ),
        call(
          'POST',
          '/v1/cash/sessions/' + opened.id + '/close',
          a.token,
          { version: 1, countedMinor: 0 },
          randomUUID(),
        ),
      ]);
      assert.deepEqual(
        attempts.map((r) => r.statusCode).sort(),
        [201, 409],
        attempts.map((r) => r.body).join('\n'),
      );
      const current = (await call('GET', '/v1/cash/sessions/' + opened.id, a.token)).json();
      if (attempts[0]!.statusCode === 201) {
        extraGross += 50000;
        assert.equal(current.state, 'OPEN');
        assert.equal(current.expected_minor, 50000);
        const closed = await call(
          'POST',
          '/v1/cash/sessions/' + opened.id + '/close',
          a.token,
          { version: current.version, countedMinor: 50000 },
          randomUUID(),
        );
        assert.equal(closed.statusCode, 201, closed.body);
      } else {
        assert.equal(current.state, 'CLOSED');
        assert.equal(current.expected_minor, 0);
      }
    },
  );
  await t.test(
    'sucursal ajena, importes manipulados y medios inválidos no registran pagos',
    async () => {
      await db.tx((sql) => sql.query('UPDATE licenses SET max_branches=2'), a.tenantId);
      const branch = (
        await call('POST', '/v1/branches', a.token, { name: 'Segunda sucursal' })
      ).json().id;
      const service = (
        await call('POST', '/v1/services', a.token, {
          branchId: branch,
          name: 'Lavado sucursal',
          durationMinutes: 20,
          prices: [{ category: 'SEDAN', amountMinor: 10000 }],
        })
      ).json();
      const order = await newOrder(branch, service.id);
      const reg = (
        await call('POST', '/v1/cash/registers', a.token, {
          branchId: a.branchId,
          name: 'Validaciones',
        })
      ).json();
      const drawer = (
        await call(
          'POST',
          '/v1/cash/sessions',
          a.token,
          { registerId: reg.id, openingMinor: 0 },
          randomUUID(),
        )
      ).json();
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            a.token,
            { orderId: order.id, sessionId: drawer.id, tenders: [cash(10000)] },
            randomUUID(),
          )
        ).json().error,
        'BRANCH_MISMATCH',
      );
      assert.equal((await call('GET', '/v1/billing/orders/' + order.id, b.token)).statusCode, 404);
      for (const tenders of [
        [cash(0.5)],
        [{ method: 'TRANSFER', amountMinor: 10000 }],
        [{ method: 'INTEGRATED_CARD', amountMinor: 10000 }],
        [cash(5000), cash(5000)],
        [cash(10000, 5000)],
      ]) {
        assert.equal(
          (
            await call(
              'POST',
              '/v1/billing/payments',
              a.token,
              { orderId: order.id, sessionId: drawer.id, tenders },
              randomUUID(),
            )
          ).statusCode,
          400,
        );
      }
      assert.equal(
        (
          await call(
            'POST',
            '/v1/billing/payments',
            a.token,
            { orderId: order.id, sessionId: drawer.id, tenders: [cash(10000)], totalMinor: 1 },
            randomUUID(),
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (await call('GET', '/v1/billing/orders/' + order.id, a.token)).json().sale,
        null,
      );
      assert.equal(
        (
          await call(
            'POST',
            '/v1/cash/sessions/' + drawer.id + '/close',
            a.token,
            { countedMinor: 0, version: drawer.version },
            randomUUID(),
          )
        ).statusCode,
        201,
      );
    },
  );
  await t.test(
    'RLS, asientos append-only y caja cerrada protegen el registro incluso con SQL directo',
    async () => {
      for (const table of [
        'cash_registers',
        'cash_sessions',
        'internal_sales',
        'payment_receipts',
        'payment_refunds',
        'cash_movements',
      ]) {
        assert.equal((await db.tx((sql) => sql.query('SELECT * FROM ' + table))).length, 0);
        assert.equal(
          (await db.tx((sql) => sql.query('SELECT * FROM ' + table), b.tenantId)).length,
          0,
        );
      }
      await assert.rejects(
        db.tx((sql) => sql.query('UPDATE payment_receipts SET amount_minor=0'), a.tenantId),
        /permission denied|append-only/,
      );
      await assert.rejects(
        db.tx((sql) => sql.query('DELETE FROM cash_movements'), a.tenantId),
        /permission denied|append-only/,
      );
      await assert.rejects(
        db.tx((sql) => sql.query('UPDATE internal_sales SET total_minor=0'), a.tenantId),
        /permission denied|append-only/,
      );
      await assert.rejects(
        db.tx(
          (sql) =>
            sql.query('UPDATE cash_sessions SET opening_minor=0,version=version+1 WHERE id=$1', [
              sessionId,
            ]),
          a.tenantId,
        ),
        /immutable/,
      );
      await assert.rejects(
        db.tx(
          (sql) =>
            sql.query(
              "INSERT INTO cash_movements(id,tenant_id,branch_id,session_id,actor_id,kind,method,amount_minor,note,idempotency_key,request_hash) VALUES ($1,$2,$3,$4,$5,'CASH_IN','CASH',1,'Intrusión',$6,'test')",
              [randomUUID(), a.tenantId, a.branchId, sessionId, a.userId, randomUUID()],
            ),
          a.tenantId,
        ),
        /not open/,
      );
    },
  );
  await t.test('reporte usa movimientos reales y respeta sucursal y suspensión', async () => {
    const from = new Date(Date.now() - 86400000).toISOString(),
      until = new Date(Date.now() + 86400000).toISOString();
    const result = await call(
      'GET',
      '/v1/billing/reports?branchId=' + a.branchId + '&from=' + from + '&until=' + until,
      a.token,
    );
    assert.equal(result.statusCode, 200, result.body);
    const rows = result.json().rows;
    assert.equal(
      rows
        .filter((r: { kind: string }) => r.kind === 'PAYMENT')
        .reduce((sum: number, r: { amount_minor: number }) => sum + r.amount_minor, 0),
      80000 + extraGross,
    );
    assert.equal(
      (
        await call(
          'GET',
          '/v1/billing/reports?branchId=' + a.branchId + '&from=' + from + '&until=' + until,
          b.token,
        )
      ).statusCode,
      404,
    );
    await db.tx((sql) => sql.query("UPDATE licenses SET status='SUSPENDED'"), a.tenantId);
    assert.equal(
      (
        await call(
          'POST',
          '/v1/cash/sessions',
          a.token,
          { registerId, openingMinor: 0 },
          randomUUID(),
        )
      ).json().error,
      'LICENSE_READ_ONLY',
    );
    assert.equal((await call('GET', '/v1/billing/payments/' + paymentId, a.token)).statusCode, 200);
  });
});
