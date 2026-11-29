import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// 0.17 en un navegador real: Kanban primero, sin búsqueda general ni indicador de presencia para
// el cliente, sucursal única sin selector, Reportes y Soporte, «Olvidé mi contraseña» y control
// de funcionalidades desde superadmin, también en un teléfono.
const origin = { origin: 'http://127.0.0.1:3100' };
async function owner(page: Page, name: string, maxBranches = 1) {
  const email = randomUUID() + '@example.test', password = 'Frase del dueño de la prueba 0.17';
  const { invitationCode } = await (await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email, maxBranches } })).json();
  const registered = await page.request.post('/api/backend/auth/register', { headers: origin, data: { email, password, businessName: name, ownerName: 'Dueña', invitationCode, acceptTerms: true } });
  expect(registered.status()).toBe(201);
  await page.goto('/');
  await page.getByLabel('Correo o identificador de acceso', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  // Cierra la ventana de novedades si aparece.
  const ok = page.getByRole('button', { name: 'Entendido', exact: true });
  if (await ok.isVisible().catch(() => false)) await ok.click();
  return { email, password, tenantId: (await registered.json()).tenantId as string };
}

test('panel del cliente: Kanban primero, sin búsqueda general ni presencia, sucursal única y teléfono', async ({ page }) => {
  await owner(page, 'Lavado Kanban ' + randomUUID().slice(0, 4), 2);
  // Sin órdenes, el tablero invita a recibir el primer vehículo; con una orden muestra las columnas.
  await expect(page.getByRole('heading', { name: 'Todo listo para tu próxima visita', exact: true })).toBeVisible();
  const branchId = (await (await page.request.get('/api/backend/branches')).json())[0].id as string;
  const services = await (await page.request.get('/api/backend/services?branchId=' + branchId)).json();
  const serviceId = ((services.items ?? services) as { id: string; name: string }[]).find((x) => x.name === 'Lavado básico')!.id;
  const vehicle = await (await page.request.post('/api/backend/vehicles', { headers: origin, data: { plate: 'K' + randomUUID().slice(0, 6).toUpperCase(), category: 'SEDAN' } })).json();
  expect((await page.request.post('/api/backend/orders', { headers: { ...origin, 'idempotency-key': randomUUID() }, data: { branchId, vehicleId: vehicle.id, serviceIds: [serviceId] } })).status()).toBe(201);
  await page.reload();
  // El tablero es lo primero, con columnas por estado real.
  for (const column of ['Pendientes', 'En espera', 'Asignadas', 'En proceso', 'Terminadas'])
    await expect(page.getByRole('heading', { name: column, exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Resumen de hoy' })).toHaveCount(0);
  // Sin búsqueda general, sin botón de tema y sin selector de sucursal (solo hay una).
  await expect(page.getByRole('button', { name: /Búsqueda rápida/ })).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Búsqueda rápida' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Usar tema/ })).toHaveCount(0);
  await expect(page.getByLabel('Sucursal de trabajo')).toHaveCount(0);
  // El menú prioriza la operación diaria y suma Reportes y Soporte.
  const menu = page.getByRole('navigation', { name: 'Menú principal' }).getByRole('button');
  const labels = (await menu.allTextContents()).map((t) => t.trim());
  expect(labels.slice(0, 3)).toEqual(['Operación', 'Recepción', 'Caja y cobros']);
  expect(labels).toContain('Reportes');
  expect(labels).toContain('Soporte');
  await page.getByRole('button', { name: 'Reportes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reportes', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Servicios más solicitados', exact: true })).toBeVisible();
  // Plantilla inicial: los servicios ya están listos.
  await page.getByRole('button', { name: 'Servicios', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lavado completo', exact: true })).toBeVisible();
  // Con una segunda sucursal aparece el selector; la interfaz se adapta sola.
  expect((await page.request.post('/api/backend/branches', { headers: origin, data: { name: 'Sucursal Norte' } })).status()).toBe(201);
  await page.reload();
  await expect(page.getByLabel('Sucursal de trabajo')).toBeVisible();
  // Teléfono: sin desplazamiento horizontal de la página; el tablero se desliza dentro.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Abrir navegación', exact: true }).click();
  await page.getByRole('button', { name: 'Operación', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pendientes', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/cashwash-v017-kanban-mobile.png', animations: 'disabled' });
});

test('«Olvidé mi contraseña» en la pantalla de entrada, de principio a fin', async ({ page }) => {
  const account = await owner(page, 'Lavado Recupera ' + randomUUID().slice(0, 4));
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
  await page.getByRole('button', { name: '¿Olvidaste tu contraseña?', exact: true }).click();
  await page.getByLabel('Correo de tu cuenta', { exact: true }).fill(account.email);
  await page.getByRole('button', { name: 'Enviar enlace', exact: true }).click();
  await expect(page.getByText(/Si el correo pertenece a una cuenta de CashWash/)).toBeVisible();
  // El correo trae un enlace de un solo uso (aquí lo entrega el hook de pruebas).
  const { link } = await (await page.request.post('http://127.0.0.1:3101/__test/reset-link', { data: { email: account.email } })).json();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Elige tu nueva contraseña', exact: true })).toBeVisible();
  expect(page.url()).not.toContain('restablecer=');
  const fresh = 'Frase recuperada desde el navegador';
  await page.getByLabel('Nueva contraseña', { exact: true }).fill(fresh);
  await page.getByLabel('Repite la contraseña', { exact: true }).fill(fresh);
  await page.getByRole('button', { name: 'Guardar contraseña', exact: true }).click();
  await expect(page.getByText(/Tu contraseña cambió/)).toBeVisible();
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
  await page.getByLabel('Correo o identificador de acceso', { exact: true }).fill(account.email);
  await page.getByLabel('Contraseña', { exact: true }).fill(fresh);
  await page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  // El mismo enlace no sirve dos veces.
  const reused = await page.request.post('/api/backend/auth/password-reset/complete', { headers: origin, data: { token: link.split('=')[1], newPassword: 'Otra frase cualquiera 2026' } });
  expect((await reused.json()).error).toBe('RESET_LINK_INVALID');
});

test('superadmin: funcionalidades por empresa, usuarios y búsqueda global; el cliente lo ve al instante', async ({ page, browser }) => {
  const client = await browser.newPage();
  const name = 'Lavado Control ' + randomUUID().slice(0, 4);
  await owner(client, name);
  // Sesión de superadmin (la activación y el login reales se prueban en onboarding.spec).
  const { token } = await (await page.request.post('http://127.0.0.1:3101/__test/admin-session')).json();
  await page.context().addCookies([{ name: 'cashwash_session', value: token, url: 'http://127.0.0.1:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.goto('/superadmin');
  await expect(page.getByRole('heading', { name: 'Empresas y licencias', exact: true })).toBeVisible();
  // Búsqueda global (solo superadmin) abre los usuarios de la empresa.
  await page.getByLabel('Buscar empresas o personas', { exact: true }).fill(name.slice(0, 14));
  await page.getByRole('button', { name: new RegExp('^' + name) }).first().click();
  await expect(page.getByRole('heading', { name: 'Usuarios de ' + name, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Usuarios de ' + name, exact: true })).toBeInViewport();
  // Funcionalidades: apagar Reportes con motivo; el cliente deja de verlo en su menú.
  await page.getByRole('button', { name: 'Funcionalidades de ' + name, exact: true }).click();
  const panel = page.getByRole('region', { name: 'Funcionalidades de ' + name, exact: true });
  await expect(panel.getByRole('heading', { name: 'Funcionalidades de ' + name, exact: true })).toBeInViewport();
  await panel.getByLabel('Buscar funcionalidad', { exact: true }).fill('report');
  await panel.getByRole('checkbox', { name: /Reportes/ }).first().uncheck();
  await panel.getByLabel('Motivo del cambio', { exact: true }).fill('El cliente contrató el plan sin reportes');
  await panel.getByRole('button', { name: /Guardar 1 cambio/ }).click();
  await expect(page.getByText('Funcionalidades de ' + name + ' actualizadas y auditadas.', { exact: true })).toBeVisible();
  await client.reload();
  await expect(client.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await expect(client.getByRole('button', { name: 'Reportes', exact: true })).toHaveCount(0);
  const blocked = await client.request.get('/api/backend/reports/summary?from=2026-11-01&through=2026-11-30');
  expect((await blocked.json()).error).toBe('FEATURE_DISABLED');
  // La cola de soporte está en su pestaña.
  await page.getByRole('button', { name: 'Soporte', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Solicitudes de soporte', exact: true })).toBeVisible();
  await client.close();
});
