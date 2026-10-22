import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

async function register(page: Page, name: string) {
  const email = randomUUID() + '@example.test',
    password = 'Passphrase de prueba ' + randomUUID();
  await page.goto('/');
  await page.getByRole('button', { name: 'Registrar mi empresa', exact: true }).click();
  await page.getByLabel('Nombre de tu car wash', { exact: true }).fill(name);
  await page.getByLabel('Tu nombre', { exact: true }).fill('Propietario de prueba');
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Crear mi empresa', exact: true }).click();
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
  await page.getByLabel('Nombre del servicio', { exact: true }).fill('Lavado exterior');
  await page.getByLabel('Precio para Sedán', { exact: true }).fill('350.00');
  await page.getByRole('button', { name: 'Guardar servicio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lavado exterior', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Equipo', exact: true }).click();
  await page.getByRole('button', { name: 'Nueva persona', exact: true }).click();
  await page.getByLabel('Nombre y apellido', { exact: true }).fill('Ana Lavadora');
  await page.getByLabel('Rol de acceso', { exact: true }).selectOption({ label: 'Lavador' });
  await page.getByRole('button', { name: 'Crear acceso', exact: true }).click();
  const workerLogin = await page
    .getByLabel('Identificador de acceso', { exact: true })
    .textContent();
  const workerInitialPassword = await page
    .getByLabel('Contraseña inicial', { exact: true })
    .textContent();
  expect(workerInitialPassword!.length).toBeGreaterThanOrEqual(24);
  await page.getByRole('button', { name: 'Ya guardé los datos', exact: true }).click();
  await page.getByRole('button', { name: 'Recepción', exact: true }).click();
  await page.getByLabel('Placa', { exact: true }).fill('A123456');
  await page.getByLabel('Marca (opcional)', { exact: true }).fill('Toyota');
  await page.getByLabel('Modelo (opcional)', { exact: true }).fill('Corolla');
  await page.getByRole('checkbox', { name: /Lavado exterior/ }).check();
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/backend/orders') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Recibir vehículo', exact: true }).click();
  const order = await (await created).json();
  expect(order.state).toBe('RECEIVED');
  expect(order.total_minor).toBe(35000);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByLabel('Empleado responsable', { exact: true })
    .selectOption({ label: 'Ana Lavadora' });
  await page.getByLabel('Área o bahía (opcional)', { exact: true }).fill('Bahía 1');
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
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Control de empleados', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Control de empleados', exact: true })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Equipo', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Control de empleados', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Control de empleados', exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Equipo', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Usar tema oscuro', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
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
