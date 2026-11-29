import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

async function register(page: Page, name: string) {
  const email = randomUUID() + '@example.test',
    password = 'Passphrase de prueba ' + randomUUID();
  const fixture = await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email } });
  const { invitationCode } = await fixture.json();
  await page.goto('/');
  await page.getByRole('button', { name: 'Tengo una invitación', exact: true }).click();
  await page.getByLabel('Código de invitación', { exact: true }).fill(invitationCode);
  await page.getByLabel('Nombre de tu car wash', { exact: true }).fill(name);
  await page.getByLabel('Tu nombre', { exact: true }).fill('Propietario de prueba');
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST',
  );
  await page.getByRole('checkbox', { name: /Acepto los Términos y condiciones/ }).check();
  await page.getByRole('button', { name: 'Activar mi empresa', exact: true }).click();
  const login = await (await response).json();
  expect(login.authenticated).toBe(true);
  expect(login.token).toBeUndefined();
  await expect(
    page.getByRole('heading', { name: 'Tu operación, en orden', exact: true }),
  ).toBeVisible();
  return { email, password };
}
test('recepción real, asignación, acceso de lavador, entrega y aislamiento entre negocios', async ({
  page,
  browser,
}, info) => {
  const browserErrors: string[] = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await register(page, 'Car wash · Entorno de pruebas');
  const cookies = await page.context().cookies();
  const session = cookies.find((cookie) => cookie.name === 'cashwash_session');
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Lax');
  expect(await page.evaluate(() => document.cookie)).not.toContain('cashwash_session');
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => /token|session|auth/i.test(key)),
    ),
  ).toEqual([]);
  await page.getByRole('button', { name: 'Servicios', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo servicio', exact: true }).click();
  // Servicio propio, distinto de los iniciales de la plantilla (0.17).
  await page.getByLabel('Nombre del servicio', { exact: true }).fill('Lavado exterior express');
  await page.getByLabel('Precio para Sedán', { exact: true }).fill('350.00');
  await page.getByRole('button', { name: 'Guardar servicio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lavado exterior express', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Áreas de lavado', exact: true }).click();
  await page.getByRole('button', { name: 'Nueva área', exact: true }).click();
  await page.getByLabel('Nombre del área', { exact: true }).fill('Bahía 1');
  const bayCreated = page.waitForResponse((r) => r.url().endsWith('/api/backend/bays') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Guardar área', exact: true }).click();
  const bay = await (await bayCreated).json();
  await expect(page.getByRole('heading', { name: 'Bahía 1', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/cashwash-areas-desktop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/tmp/cashwash-areas-mobile.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Equipo', exact: true }).click();
  // 0.17: el dueño solicita la cuenta a soporte; LosYordis la crea (aquí, con el hook de pruebas).
  await page.getByRole('button', { name: 'Solicitar nueva persona', exact: true }).click();
  await page.getByLabel('Nombre y apellido', { exact: true }).fill('Ana Lavadora');
  await page.getByLabel('Rol de acceso', { exact: true }).selectOption({ label: 'Lavador' });
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(page.getByText(/Solicitud enviada a soporte/)).toBeVisible();
  const issued = await (await page.request.post('http://127.0.0.1:3101/__test/fulfil-user-request')).json();
  const workerLogin = issued.login as string;
  const workerInitialPassword = issued.temporaryPassword as string;
  expect(workerInitialPassword.length).toBeGreaterThanOrEqual(24);
  await page.getByRole('button', { name: 'Soporte', exact: true }).click();
  await expect(page.getByText('Completada', { exact: true }).first()).toBeVisible();
  // El dueño no restablece accesos: lo pide a CashWash con un clic.
  await page.getByRole('button', { name: 'Equipo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restablecer acceso', exact: true })).toHaveCount(0);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Pedir a soporte que restablezca', exact: true }).click();
  await expect(page.getByText(/CashWash restablecerá el acceso/)).toBeVisible();
  await page.getByRole('button', { name: 'Recepción', exact: true }).click();
  await page.getByLabel('Placa', { exact: true }).fill('A123456');
  await page.getByLabel('Marca (opcional)', { exact: true }).fill('Toyota');
  await page.getByLabel('Modelo (opcional)', { exact: true }).fill('Corolla');
  await page.getByRole('checkbox', { name: /Lavado exterior express/ }).check();
  await page.getByLabel('Área o bahía (opcional)', { exact: true }).selectOption(bay.id);
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/backend/orders') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Recibir vehículo', exact: true }).click();
  const order = await (await created).json();
  expect(order.state).toBe('RECEIVED');
  expect(order.total_minor).toBe(35000);
  expect(order.bay_id).toBe(bay.id);
  expect(order.bay).toBe('Bahía 1');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByLabel('Empleado responsable', { exact: true })
    .selectOption({ label: 'Ana Lavadora' });
  await page.getByLabel('Área o bahía (opcional)', { exact: true }).selectOption(bay.id);
  let mutation = page.waitForResponse(
    (r) => r.url().endsWith('/assignment') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar asignación', exact: true }).click();
  expect((await mutation).status()).toBe(200);
  await expect(
    page.getByRole('dialog').getByText('Ana Lavadora', { exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel('Nuevo estado', { exact: true }).selectOption('EXTERIOR');
  mutation = page.waitForResponse(
    (r) => r.url().endsWith('/state') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar estado', exact: true }).click();
  expect((await mutation).status()).toBe(200);
  await expect(page.getByLabel('Nuevo estado', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'A123456', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('operacion-desktop.png'), fullPage: true });
  await page.screenshot({ path: '/tmp/cashwash-web-desktop.png', fullPage: true });
  const workerContext = await browser.newContext({
    baseURL: 'http://127.0.0.1:3100',
    viewport: { width: 390, height: 844 },
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
  });
  const worker = await workerContext.newPage();
  worker.on('pageerror', (error) => browserErrors.push(error.message));
  await worker.goto('/');
  await worker.getByLabel('Correo o identificador de acceso', { exact: true }).fill(workerLogin!);
  await worker.getByLabel('Contraseña', { exact: true }).fill(workerInitialPassword!);
  await worker.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(
    worker.getByRole('heading', { name: 'Haz tuya esta cuenta', exact: true }),
  ).toBeVisible();
  const workerPassword = 'Nueva contraseña de prueba ' + randomUUID();
  await worker.getByLabel('Contraseña actual', { exact: true }).fill(workerInitialPassword!);
  await worker.getByLabel('Nueva contraseña', { exact: true }).fill(workerPassword);
  await worker.getByLabel('Confirmar nueva contraseña', { exact: true }).fill(workerPassword);
  await worker.getByRole('button', { name: 'Guardar contraseña', exact: true }).click();
  await expect(
    worker.getByText('Contraseña actualizada. Inicia sesión con tu nueva contraseña.', {
      exact: true,
    }),
  ).toBeVisible();
  await worker.getByLabel('Correo o identificador de acceso', { exact: true }).fill(workerLogin!);
  await worker.getByLabel('Contraseña', { exact: true }).fill(workerPassword);
  await worker.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(worker.getByRole('heading', { name: 'A123456', exact: true })).toBeVisible();
  await expect(worker.getByRole('button', { name: 'Configuración', exact: true })).toHaveCount(0);
  await expect(worker.getByRole('button', { name: 'Servicios', exact: true })).toHaveCount(0);
  await expect(worker.getByText(/RD\$/)).toHaveCount(0);
  expect(
    await worker.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await worker.screenshot({ path: info.outputPath('operacion-mobile.png'), fullPage: true });
  await worker.screenshot({ path: '/tmp/cashwash-web-mobile.png', fullPage: true });
  await worker.getByRole('button', { name: 'Ver orden A123456', exact: true }).click();
  await expect(worker.getByRole('option', { name: 'Entregado', exact: true })).toHaveCount(0);
  await worker.getByLabel('Nuevo estado', { exact: true }).selectOption('READY');
  mutation = worker.waitForResponse(
    (r) => r.url().endsWith('/state') && r.request().method() === 'PATCH',
  );
  await worker.getByRole('button', { name: 'Guardar estado', exact: true }).click();
  expect((await mutation).status()).toBe(200);
  await page.getByRole('button', { name: 'Actualizar tablero', exact: true }).click();
  await expect(page.getByText('Listo para entregar', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver orden A123456', exact: true }).click();
  await page.getByLabel('Nuevo estado', { exact: true }).selectOption('DELIVERED');
  page.once('dialog', (dialog) => dialog.accept());
  mutation = page.waitForResponse(
    (r) => r.url().endsWith('/state') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar estado', exact: true }).click();
  expect((await mutation).status()).toBe(200);
  await expect(
    page.getByRole('dialog').getByText('Entregado', { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Todo listo para tu próxima visita', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Tu operación, en orden', exact: true }),
  ).toBeVisible();
  const cancelledVisit = await page.request.post('/api/backend/orders', {
    headers: { origin: 'http://127.0.0.1:3100', 'idempotency-key': randomUUID() },
    data: { branchId: order.branch_id, vehicleId: order.vehicle_id, serviceIds: [order.lines[0].service_id] },
  });
  expect(cancelledVisit.status()).toBe(201);
  const cancelledOrder = await cancelledVisit.json();
  // 0.17: sin lavador ni área elegidos, la orden se asigna sola al lavador libre (Ana).
  expect(cancelledOrder.state).toBe('ASSIGNED');
  expect(cancelledOrder.assigned_user_id).toBeTruthy();
  const cancellation = await page.request.patch('/api/backend/orders/' + cancelledOrder.id + '/state', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: { state: 'CANCELLED', version: cancelledOrder.version, note: 'Cliente cancela su segunda visita de prueba' },
  });
  expect(cancellation.status()).toBe(200);
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Historial de órdenes', exact: true })).toBeVisible();
  await expect(page.getByRole('table').getByText('Entregado', { exact: true })).toBeVisible();
  await expect(page.getByRole('table').getByText('Cancelado', { exact: true })).toBeVisible();
  const receptionDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(order.created_at));
  await page.getByLabel('Buscar placa en historial', { exact: true }).fill('a 123-456');
  await page.getByLabel('Estado de la orden', { exact: true }).selectOption('DELIVERED');
  await page.getByLabel('Recibido desde', { exact: true }).fill(receptionDay);
  await page.getByLabel('Recibido hasta', { exact: true }).fill(receptionDay);
  await page.getByRole('button', { name: 'Buscar órdenes', exact: true }).click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2);
  await expect(page.getByRole('table').getByText('Cancelado', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Ver visita / }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Historial de la orden', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/Propietario de prueba/).first()).toBeVisible();
  await expect(page.getByLabel('Nuevo estado', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await page.getByRole('button', { name: 'Limpiar filtros', exact: true }).click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(3);
  await page.getByLabel('Buscar placa en historial', { exact: true }).fill('ZZ999');
  await page.getByRole('button', { name: 'Buscar órdenes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sin órdenes para esta búsqueda', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Limpiar filtros', exact: true }).click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(3);
  await page.screenshot({ path: '/tmp/cashwash-history-desktop.png', fullPage: true, animations: 'disabled' });
  await worker.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await worker.getByRole('button', { name: 'Abrir navegación', exact: true }).click();
  await worker.getByRole('button', { name: 'Historial', exact: true }).click();
  // Ana ve sus dos órdenes: la entregada y la cancelada que se le asignó automáticamente (0.17).
  await expect(worker.getByRole('table').getByRole('row')).toHaveCount(3);
  await expect(worker.getByRole('table').getByRole('columnheader', { name: 'Importe de orden', exact: true })).toHaveCount(0);
  await expect(worker.getByText(/RD\$/)).toHaveCount(0);
  expect(await worker.getByRole('region', { name: 'Resultados del historial', exact: true }).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await worker.getByRole('button', { name: /^Ver visita / }).first().scrollIntoViewIfNeeded();
  await expect(worker.getByRole('button', { name: /^Ver visita / }).first()).toBeInViewport();
  expect(await worker.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await worker.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await worker.screenshot({ path: '/tmp/cashwash-history-mobile.png', fullPage: true, animations: 'disabled' });
  const otherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
  const other = await otherContext.newPage();
  await register(other, 'Segunda empresa · Pruebas');
  expect((await other.request.get('/api/backend/orders/' + order.id)).status()).toBe(404);
  const own = await (await page.request.get('/api/backend/session/context')).json();
  const foreign = await (
    await other.request.get('/api/backend/session/context', {
      headers: { authorization: 'Bearer ' + session!.value },
    })
  ).json();
  expect(foreign.tenant.id).not.toBe(own.tenant.id);
  await page.getByRole('button', { name: 'Áreas de lavado', exact: true }).click();
  // Las 3 áreas de la plantilla inicial (0.17) y la Bahía 1 creada en la prueba, todas libres.
  await expect(page.getByText('0 vehículo(s)', { exact: true })).toHaveCount(4);
  await page.getByRole('button', { name: 'Editar área Bahía 1', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Área activa', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Guardar área', exact: true }).click();
  await expect(page.getByText('Desactivada', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.getByLabel('Nombre comercial', { exact: true }).fill('Borrador sin guardar');
  await page.getByRole('button', { name: 'Desactivar animaciones', exact: true }).click();
  await page.getByRole('button', { name: 'Activar animaciones', exact: true }).click();
  await expect(page.getByLabel('Nombre comercial', { exact: true })).toHaveValue('Borrador sin guardar');
  await page.getByRole('checkbox', { name: 'Control de empleados', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Control de empleados', exact: true }),
  ).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Equipo', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Control de empleados', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Control de empleados', exact: true }),
  ).toBeChecked();
  await expect(page.getByRole('button', { name: 'Equipo', exact: true })).toBeVisible();
  // 0.17: tema automático según el navegador (prefers-color-scheme), sin botón y en tiempo real.
  await expect(page.getByRole('button', { name: /Usar tema (oscuro|claro)/ })).toHaveCount(0);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.route('**/api/auth/logout', (route) => route.abort());
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await expect(
    page.getByText('No se pudo cerrar la sesión. Comprueba tu conexión e inténtalo de nuevo.', {
      exact: true,
    }),
  ).toBeVisible();
  await page.unroute('**/api/auth/logout');
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }),
  ).toBeVisible();
  expect(
    (await page.context().cookies()).some((cookie) => cookie.name === 'cashwash_session'),
  ).toBe(false);
  expect((await page.request.get('/api/backend/me')).status()).toBe(401);
  await otherContext.close();
  await workerContext.close();
  expect(browserErrors).toEqual([]);
});

test('BFF rechaza CSRF, rutas arbitrarias, cuerpos excesivos y acceso sin sesión', async ({
  request,
}) => {
  expect((await request.get('/api/backend/session/context')).status()).toBe(401);
  expect(
    (
      await request.post('/api/auth/login', {
        headers: { origin: 'https://attacker.example' },
        data: { email: 'nobody@example.test', password: 'test-only-passphrase' },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post('/api/auth/login', {
        data: { email: 'nobody@example.test', password: 'test-only-passphrase' },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post('/api/auth/login', {
        headers: {
          origin: 'http://127.0.0.1:3100',
          'content-type': 'application/x-www-form-urlencoded',
        },
        data: 'email=abc',
      })
    ).status(),
  ).toBe(415);
  expect(
    (
      await request.post('/api/auth/login', {
        headers: { origin: 'http://127.0.0.1:3100' },
        data: { text: 'x'.repeat(33000) },
      })
    ).status(),
  ).toBe(400);
  expect((await request.get('/api/backend/auth/login')).status()).toBe(404);
  expect((await request.get('/api/backend/unknown')).status()).toBe(404);
});

test('caja real: apertura, cobro mixto, descuento, reembolso y cierre con diferencia', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await register(page, 'Car wash · Caja de pruebas');
  await page.getByRole('button', { name: 'Servicios', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo servicio', exact: true }).click();
  await page.getByLabel('Nombre del servicio', { exact: true }).fill('Lavado para prueba de caja');
  await page.getByLabel('Precio para Sedán', { exact: true }).fill('350.00');
  await page.getByRole('button', { name: 'Guardar servicio', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Lavado para prueba de caja', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Recepción', exact: true }).click();
  await page.getByLabel('Placa', { exact: true }).fill('Z987654');
  await page.getByRole('checkbox', { name: /Lavado para prueba de caja/ }).check();
  await page.getByRole('button', { name: 'Recibir vehículo', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Caja y cobros', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Caja y cobros', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Caja y cobros', exact: true }).click();
  await page.getByRole('button', { name: 'Crear caja', exact: true }).click();
  await page.getByLabel('Nombre de la caja', { exact: true }).fill('Caja de prueba');
  await page.getByRole('button', { name: 'Guardar caja', exact: true }).click();
  await expect(page.getByLabel('Caja de trabajo', { exact: true })).toContainText('Caja de prueba');
  await page.getByRole('button', { name: 'Abrir turno', exact: true }).click();
  await page.getByLabel('Fondo inicial en RD$', { exact: true }).fill('100.00');
  await page.getByRole('button', { name: 'Confirmar apertura', exact: true }).click();
  await expect(page.getByTestId('cash-expected')).toHaveText('RD$100.00');
  await page.getByRole('button', { name: 'Abrir cuenta Z987654', exact: true }).click();
  await page.getByText('Aplicar descuento autorizado', { exact: true }).click();
  await page.getByLabel('Descuento en RD$', { exact: true }).fill('50.00');
  await page
    .getByLabel('Motivo del descuento', { exact: true })
    .fill('Descuento de prueba autorizado');
  await page.getByLabel('Importe aplicado 1 en RD$', { exact: true }).fill('100.00');
  await page.getByLabel('Efectivo recibido 1 en RD$ (opcional)', { exact: true }).fill('200.00');
  await page.getByRole('button', { name: 'Añadir medio de pago', exact: true }).click();
  await page.getByLabel('Medio de pago 2', { exact: true }).selectOption('TRANSFER');
  await page.getByLabel('Importe aplicado 2 en RD$', { exact: true }).fill('200.00');
  await page.getByLabel('Referencia del pago 2', { exact: true }).fill('transferencia-efímera-e2e');
  const recorded = page.waitForResponse(
    (r) => r.url().endsWith('/api/backend/billing/payments') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Registrar pago recibido', exact: true }).click();
  const response = await recorded;
  expect(response.status()).toBe(201);
  const payment = await response.json();
  expect(payment.amount_minor).toBe(30000);
  expect(payment.fiscal).toBe(false);
  expect(payment.recording).toBe('MANUAL');
  await expect(
    page.getByRole('heading', { name: 'RECIBO INTERNO · NO FISCAL', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Recibido RD$200.00 · Cambio RD$100.00', { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('recibo-interno.png'), fullPage: true });
  await page.screenshot({ path: '/tmp/cashwash-recibo.png', fullPage: true });
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await expect(page.getByTestId('cash-expected')).toHaveText('RD$200.00');
  await page.getByRole('button', { name: 'Entrada o salida', exact: true }).click();
  await page.getByLabel('Importe en RD$', { exact: true }).fill('30.00');
  await page.getByLabel('Motivo del movimiento', { exact: true }).fill('Gasto menor de prueba');
  await page.getByRole('button', { name: 'Registrar movimiento', exact: true }).click();
  await expect(page.getByTestId('cash-expected')).toHaveText('RD$170.00');
  await page.getByRole('button', { name: 'Recibos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Movimiento reducido del dispositivo', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Recibos', exact: true })).toHaveClass('active');
  await page
    .getByRole('button', { name: '#' + payment.id.slice(0, 8).toUpperCase(), exact: true })
    .click();
  await page.getByRole('button', { name: 'Registrar reembolso', exact: true }).click();
  await page
    .getByLabel('Motivo del reembolso', { exact: true })
    .fill('Devolución completa de prueba');
  await page
    .getByLabel('Referencia de devolución externa', { exact: true })
    .fill('devolución-efímera-e2e');
  await page.getByRole('button', { name: 'Confirmar dinero devuelto', exact: true }).click();
  await expect(
    page.getByText('Reembolso registrado. El recibo original se conserva.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.receipt-refunded')).toContainText('REEMBOLSADO');
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await expect(page.getByTestId('cash-expected')).toHaveText('RD$70.00');
  await expect(page.getByRole('cell', { name: 'Reembolsado', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar turno', exact: true }).click();
  await page.getByLabel('Efectivo contado en RD$', { exact: true }).fill('60.00');
  await expect(page.getByText('Diferencia del arqueo: RD$-10.00', { exact: true })).toBeVisible();
  await page
    .getByLabel('Motivo de diferencia / observaciones', { exact: true })
    .fill('Diferencia documentada de prueba');
  await page.getByRole('button', { name: 'Confirmar cierre de turno', exact: true }).click();
  await expect(page.getByText('Diferencia documentada de prueba', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Esta caja no tiene un turno abierto', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reportes', exact: true }).click();
  await page.getByRole('button', { name: 'Consultar reporte', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Salida de efectivo', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/tmp/cashwash-caja-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.reload();
  const persisted = await (
    await page.request.get('/api/backend/billing/payments/' + payment.id)
  ).json();
  expect(persisted.refund_id).not.toBeNull();
  expect(persisted.sale.total_minor).toBe(30000);
  expect(errors).toEqual([]);
});
