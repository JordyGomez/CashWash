import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { totp } from '../../apps/api/src/security.js';

test('fundador activa MFA, concede licencia por invitación y suspende sin ampliar permisos del dueño', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Registrar mi empresa', exact: true })).toHaveCount(
    0,
  );
  const anonymous = await page.request.post('/api/backend/auth/register', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: {},
  });
  expect(anonymous.status()).toBe(403);
  const founder = await (
    await page.request.post('http://127.0.0.1:3101/__test/founder', {
      data: { email: 'jordygtbusiness@gmail.com' },
    })
  ).json();
  await page.goto('/superadmin/activar');
  await page.getByLabel('Correo fundador', { exact: true }).fill(founder.email);
  await page
    .getByLabel('Código privado de activación', { exact: true })
    .fill(founder.invitationCode);
  await page.getByRole('button', { name: 'Configurar mi acceso', exact: true }).click();
  const seed = page.getByLabel('Clave para tu autenticador', { exact: true });
  await expect(seed).toBeVisible();
  await page
    .getByLabel('Tu nueva contraseña', { exact: true })
    .fill('Contraseña privada de prueba del fundador 2026');
  await page
    .getByLabel('Confirmar tu contraseña', { exact: true })
    .fill('Contraseña privada de prueba del fundador 2026');
  await page
    .getByLabel('Código del autenticador', { exact: true })
    .fill(totp(await seed.inputValue()));
  const activation = page.waitForResponse((r) => r.url().endsWith('/api/auth/founder/complete'));
  await page.getByRole('button', { name: 'Activar mi superadmin', exact: true }).click();
  const result = await (await activation).json();
  expect(result.authenticated).toBe(true);
  expect(result.token).toBeUndefined();
  await expect(
    page.getByRole('heading', { name: 'Empresas y licencias', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/superadmin$/);
  await page.screenshot({
    path: '/tmp/cashwash-interface-superadmin.png',
    fullPage: true,
    animations: 'disabled',
  });
  const email = randomUUID() + '@example.test',
    name = 'Empresa autorizada ' + randomUUID().slice(0, 8);
  await page.getByRole('button', { name: 'Invitar empresa con licencia', exact: true }).click();
  await page.getByLabel('Correo del propietario', { exact: true }).fill(email);
  await page.getByLabel('Nombre del plan', { exact: true }).fill('Plan comercial de prueba');
  // Visual preferences must never recreate an unfinished licensing form.
  await page.getByRole('button', { name: 'Desactivar animaciones', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Activar animaciones', exact: true }).click();
  await expect(page.getByLabel('Nombre del plan', { exact: true })).toHaveValue('Plan comercial de prueba');
  await expect(page.getByLabel('Correo del propietario', { exact: true })).toHaveValue(email);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Período contratado', { exact: true }).selectOption('MONTHLY');
  await page.getByLabel('Precio acordado por período (opcional)', { exact: true }).fill('1299.00');
  // Un ciclo mensual no pide fecha: vence un mes después de que el dueño active la cuenta.
  await expect(page.getByLabel('Vencimiento de licencia', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/El vencimiento se calcula al activarse la empresa/)).toBeVisible();
  await page
    .getByLabel('Motivo o referencia de autorización', { exact: true })
    .fill('Contrato autorizado por LosYordis para prueba aislada');
  await page.getByRole('button', { name: 'Emitir invitación autorizada', exact: true }).click();
  const invitation = page.getByLabel('Código de invitación generado', { exact: true });
  await expect(invitation).toBeVisible();
  const invitationCode = await invitation.inputValue();
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
  const owner = await context.newPage();
  try {
    await owner.goto('/');
    await owner.getByRole('button', { name: 'Tengo una invitación', exact: true }).click();
    await owner.getByLabel('Código de invitación', { exact: true }).fill(invitationCode);
    await owner.getByLabel('Nombre de tu car wash', { exact: true }).fill(name);
    await owner.getByLabel('Tu nombre', { exact: true }).fill('Propietario invitado');
    await owner.getByLabel('Correo electrónico', { exact: true }).fill(email);
    await owner
      .getByLabel('Contraseña', { exact: true })
      .fill('Contraseña de la empresa invitada 2026');
    await owner.getByRole('checkbox', { name: /Acepto los Términos y condiciones/ }).check();
    await owner.getByRole('button', { name: 'Activar mi empresa', exact: true }).click();
    await expect(
      owner.getByRole('heading', { name: 'Tu operación, en orden', exact: true }),
    ).toBeVisible();
    const session = await (await owner.request.get('/api/backend/session/context')).json();
    expect(session.license.status).toBe('ACTIVE');
    expect(session.license.approved).toBe(true);
    expect((await owner.request.get('/api/backend/platform/tenants')).status()).toBe(403);
    await owner.getByRole('button', { name: 'Configuración', exact: true }).click();
    await expect(owner.getByRole('heading', { name: 'Mi licencia', exact: true })).toBeVisible();
    await expect(owner.getByText('Plan comercial de prueba', { exact: true })).toBeVisible();
    await expect(owner.getByText('Mensual', { exact: true })).toBeVisible();
    await expect(owner.getByText('Activada el', { exact: true })).toBeVisible();
    const activated = await (await owner.request.get('/api/backend/tenant')).json();
    const firstPeriod = new Date(activated.license.expires_at).getTime() - new Date(activated.license.activated_at).getTime();
    expect(firstPeriod).toBeGreaterThan(27 * 86400000);
    expect(firstPeriod).toBeLessThan(32 * 86400000);
    const contract = await (await owner.request.get('/api/backend/tenant')).json();
    expect(contract.license.price_minor).toBe(129900);
    await page.reload();
    // Cobro manual: se registra un pago recibido fuera del sistema y la licencia se renueva.
    await page.getByRole('button', { name: 'Registrar pago de ' + name, exact: true }).click();
    const payment = page.getByRole('region', { name: 'Registrar pago de ' + name, exact: true });
    await expect(payment.getByLabel('Importe recibido', { exact: true })).toHaveValue('1299.00');
    await payment.getByLabel('Medio de pago', { exact: true }).selectOption('TRANSFER');
    await payment.getByLabel('Referencia (opcional)', { exact: true }).fill('TRF-E2E-001');
    await payment.getByLabel('Meses pagados', { exact: true }).fill('2');
    await payment.getByRole('button', { name: 'Revisar pago', exact: true }).click();
    await expect(payment.getByRole('heading', { name: 'Revisa el pago', exact: true })).toBeVisible();
    await expect(payment.getByText('TRF-E2E-001', { exact: true })).toBeVisible();
    await payment.getByRole('button', { name: 'Confirmar pago y renovar', exact: true }).click();
    await expect(page.getByText(/registrado\. .* queda activa hasta /)).toBeVisible();
    // Esperar a que el listado se refresque evita abrir la licencia con una versión vieja.
    // Un mes desde la activación más dos meses pagados: unos 90 días.
    await expect(page.getByText(/Vence en (8\d|9\d) días/)).toBeVisible();
    const renewed = await (await owner.request.get('/api/backend/session/context')).json();
    expect(renewed.license.status).toBe('ACTIVE');
    expect(new Date(renewed.license.expiresAt).getTime()).toBeGreaterThan(Date.now() + 85 * 86400000);
    await page.getByRole('button', { name: 'Conceder días a ' + name, exact: true }).click();
    const extension = page.getByRole('region', { name: 'Conceder días a ' + name, exact: true });
    await extension.getByLabel('Días adicionales', { exact: true }).fill('5');
    await extension.getByLabel('Motivo de la concesión', { exact: true }).fill('Compensación por mantenimiento programado');
    await extension.getByRole('button', { name: 'Conceder días', exact: true }).click();
    await expect(page.getByText(/5 días concedidos a /)).toBeVisible();
    await expect(page.getByText(/Vence en (9\d|10\d) días/)).toBeVisible();
    await page.getByRole('button', { name: 'Ver pagos de ' + name, exact: true }).click();
    const payments = page.getByRole('region', { name: 'Pagos de ' + name, exact: true });
    await expect(payments.getByText('Transferencia bancaria', { exact: false })).toBeVisible();
    await expect(payments.getByText('TRF-E2E-001', { exact: true })).toBeVisible();
    await payments.getByRole('button', { name: 'Cerrar pagos', exact: true }).click();
    // En un teléfono, con la página desplazada hasta el final, la licencia se abre desde arriba.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.getByRole('button', { name: 'Gestionar licencia de ' + name, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Licencia de ' + name, exact: true })).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel('Estado de licencia', { exact: true }).selectOption('SUSPENDED');
    await page
      .getByLabel('Motivo o referencia de autorización', { exact: true })
      .fill('Suspensión autorizada para verificar control de licencia');
    await page.getByRole('button', { name: 'Guardar licencia', exact: true }).click();
    await expect(
      page.getByText('Licencia actualizada y autorización auditada.', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Ver historial de ' + name, exact: true }).click();
    const history = page.getByRole('region', { name: 'Historial de licencia de ' + name, exact: true });
    await expect(history.getByRole('heading', { name: 'Historial de licencia de ' + name, exact: true })).toBeInViewport();
    await expect(history.getByRole('heading', { name: 'Licencia suspendida', exact: true })).toBeVisible();
    await expect(history.getByRole('heading', { name: 'Días adicionales concedidos', exact: true })).toBeVisible();
    await expect(history.getByText('Suspensión autorizada para verificar control de licencia', { exact: true })).toBeVisible();
    await expect(history.getByRole('heading', { name: 'Licencia activada', exact: true })).toBeVisible();
    await expect(history.getByRole('heading', { name: 'Pago registrado y licencia renovada', exact: true })).toBeVisible();
    const suspension = history.locator('article', {
      hasText: 'Suspensión autorizada para verificar control de licencia',
    });
    await suspension.getByText('Ver condiciones anteriores', { exact: true }).click();
    await expect(suspension.getByRole('group').getByText('Activa', { exact: true })).toBeVisible();
    const blocked = await owner.request.post('/api/backend/customers', {
      headers: { origin: 'http://127.0.0.1:3100' },
      data: { name: 'No debe crearse' },
    });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).error).toBe('LICENSE_READ_ONLY');
    await owner.reload();
    // Al suspenderse aparece la pantalla de bloqueo; desde ahí se puede seguir consultando.
    const lock = owner.getByRole('alertdialog', { name: 'Tu licencia de CashWash está suspendida', exact: true });
    await expect(lock).toBeVisible();
    await lock.getByRole('button', { name: 'Consultar mi historial (solo lectura)' }).click();
    await expect(owner.getByText(/Tu licencia permite consultar el historial/)).toBeVisible();
  } finally {
    await context.close();
  }
});
