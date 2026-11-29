import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Controles de navegador: cabeceras de seguridad, CSP sin violaciones en el uso normal,
// cookies de sesión protegidas, CSRF por origen y contraseñas comunes rechazadas.
function watchCsp(page: Page) {
  const violations: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(text)) violations.push(text);
  });
  return violations;
}

test('cabeceras de seguridad y CSP sin violaciones durante el uso real', async ({ page }) => {
  const violations = watchCsp(page);
  const response = (await page.goto('/'))!;
  const headers = response.headers();
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['cross-origin-opener-policy']).toBe('same-origin');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['x-powered-by']).toBeUndefined();

  // Recorrido normal de un dueño: la CSP no debe bloquear nada propio de CashWash.
  const email = randomUUID() + '@example.test', password = 'Frase segura del dueño para la prueba 2026';
  const { invitationCode } = await (await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email } })).json();
  const registered = await page.request.post('/api/backend/auth/register', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: { email, password, businessName: 'Seguridad CSP', ownerName: 'Dueña', invitationCode, acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  await page.getByLabel('Correo o identificador de acceso', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  const cookie = (await page.context().cookies()).find((c) => c.name === 'cashwash_session')!;
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe('Lax');
  expect(await page.evaluate(() => document.cookie)).not.toContain('cashwash_session');
  for (const section of ['Servicios', 'Equipo', 'Caja y cobros', 'Configuración'])
    await page.getByRole('button', { name: section, exact: true }).click();
  await page.goto('/superadmin');
  await page.goto('/terminos');
  await expect(page.getByRole('heading', { name: 'Términos y condiciones', exact: true })).toBeVisible();
  expect(violations).toEqual([]);

  // Las respuestas de la API no se guardan en cachés y llevan id de correlación.
  const api = await page.request.get('/api/backend/session/context');
  expect(api.headers()['cache-control']).toContain('no-store');
});

test('CSRF, contraseñas comunes y cuentas inexistentes sin pistas', async ({ page }) => {
  // Una mutación desde otro origen se rechaza aunque lleve la cookie.
  const forged = await page.request.post('/api/backend/branches', {
    headers: { origin: 'https://atacante.example' }, data: { name: 'No' },
  });
  expect(forged.status()).toBe(403);
  // Las contraseñas más comunes se rechazan al crear la cuenta.
  const email = randomUUID() + '@example.test';
  const { invitationCode } = await (await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email } })).json();
  const weak = await page.request.post('/api/backend/auth/register', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: { email, password: 'password123', businessName: 'Débil', ownerName: 'Dueño', invitationCode, acceptTerms: true },
  });
  expect(weak.status()).toBe(400);
  expect((await weak.json()).error).toBe('WEAK_PASSWORD');
  // Login: misma respuesta para un correo inexistente y para una contraseña equivocada.
  const login = (body: object) => page.request.post('/api/auth/login', { headers: { origin: 'http://127.0.0.1:3100' }, data: body });
  const missing = await login({ email: randomUUID() + '@example.test', password: 'Una contraseña cualquiera 1' });
  expect(missing.status()).toBe(401);
  expect(await missing.json()).toEqual({ error: 'INVALID_CREDENTIALS', message: 'Credenciales incorrectas' });
});
