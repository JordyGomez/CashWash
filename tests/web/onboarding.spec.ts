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
  const email = randomUUID() + '@example.test',
    name = 'Empresa autorizada ' + randomUUID().slice(0, 8);
  await page.getByRole('button', { name: 'Invitar empresa con licencia', exact: true }).click();
  await page.getByLabel('Correo del propietario', { exact: true }).fill(email);
  await page.getByLabel('Nombre del plan', { exact: true }).fill('Plan comercial de prueba');
  // Visiting the world must preserve an unfinished licensing form.
  await page.getByRole('button', { name: 'Mundo CashWash', exact: true }).click();
  await expect(page.getByRole('img', { name: /Miniatura artística 3D/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Volver al superadmin', exact: true }).click();
  await expect(page.getByLabel('Nombre del plan', { exact: true })).toHaveValue('Plan comercial de prueba');
  await expect(page.getByLabel('Correo del propietario', { exact: true })).toHaveValue(email);
  await expect(page.getByRole('img', { name: /Miniatura artística 3D/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Mundo CashWash', exact: true }).click();
  await expect(page.getByRole('img', { name: /Miniatura artística 3D/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Nombre del plan', { exact: true })).toHaveValue('Plan comercial de prueba');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Período contratado', { exact: true }).selectOption('MONTHLY');
  await page.getByLabel('Precio acordado por período (opcional)', { exact: true }).fill('1299.00');
  await page
    .getByLabel('Vencimiento de licencia', { exact: true })
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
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
    const contract = await (await owner.request.get('/api/backend/tenant')).json();
    expect(contract.license.price_minor).toBe(129900);
    await page.reload();
    await page.getByRole('button', { name: 'Gestionar licencia de ' + name, exact: true }).click();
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
    await expect(history.getByRole('heading', { name: 'Condiciones actualizadas', exact: true })).toBeVisible();
    await expect(history.getByText('Suspensión autorizada para verificar control de licencia', { exact: true })).toBeVisible();
    await expect(history.getByRole('heading', { name: 'Licencia aprobada', exact: true })).toBeVisible();
    await history.getByText('Ver condiciones anteriores', { exact: true }).click();
    await expect(history.getByRole('group').getByText('Activa', { exact: true })).toBeVisible();
    const blocked = await owner.request.post('/api/backend/customers', {
      headers: { origin: 'http://127.0.0.1:3100' },
      data: { name: 'No debe crearse' },
    });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).error).toBe('LICENSE_READ_ONLY');
    await owner.reload();
    await expect(owner.getByText(/Tu licencia permite consultar el historial/)).toBeVisible();
  } finally {
    await context.close();
  }
});
