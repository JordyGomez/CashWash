import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('Isla Turquesa: pausa persistente, movimiento reducido y acceso directo a la operación', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const scene = page.getByRole('img', { name: /Miniatura artística 3D/ });
  await expect(scene).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pausar animaciones', exact: true })).toBeVisible();
  const motionState = () => scene.locator('..').getAttribute('data-motion');
  await expect.poll(motionState).toBe('running');
  await page.getByRole('button', { name: 'Pausar animaciones', exact: true }).click();
  await expect.poll(motionState).toBe('paused');
  // A paused CSS timeline must actually stop, not only change the button label.
  expect(
    await scene.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations === Infinity)
        .every((animation) => animation.playState === 'paused'),
    ),
  ).toBe(true);
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Reanudar animaciones', exact: true }),
  ).toBeVisible();
  await expect.poll(motionState).toBe('paused');
  await page.screenshot({
    path: '/tmp/cashwash-island-login.png',
    fullPage: true,
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(
    page.getByRole('button', {
      name: 'Movimiento reducido del dispositivo',
      exact: true,
    }),
  ).toBeDisabled();
  expect(await scene.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(
    0,
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByLabel('Correo o identificador de acceso', { exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }),
  ).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const email = randomUUID() + '@example.test';
  const invitation = await page.request.post('http://127.0.0.1:3101/__test/invitation', {
    data: { email },
  });
  const { invitationCode } = await invitation.json();
  await page.getByRole('button', { name: 'Tengo una invitación', exact: true }).click();
  await page.getByLabel('Código de invitación', { exact: true }).fill(invitationCode);
  await page.getByLabel('Nombre de tu car wash', { exact: true }).fill('Isla de pruebas');
  await page.getByLabel('Tu nombre', { exact: true }).fill('Propietario');
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('Frase de prueba ' + randomUUID());
  await page.getByRole('button', { name: 'Activar mi empresa', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Tu operación, en orden', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Abrir navegación', exact: true }).click();
  await page.getByRole('button', { name: 'Servicios', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo servicio', exact: true }).click();
  await page.getByLabel('Nombre del servicio', { exact: true }).fill('Lavado Isla');
  await page.getByLabel('Precio para Sedán', { exact: true }).fill('350.00');
  await page.getByRole('button', { name: 'Guardar servicio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lavado Isla', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Abrir navegación', exact: true }).click();
  await page.evaluate(() =>
    localStorage.setItem('cashwash_world_view', '{"night":"invalid","angle":999}'),
  );
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await expect(
    page.getByRole('heading', {
      name: 'Tu car wash, en otra dimensión.',
      exact: true,
    }),
  ).toBeVisible();
  await expect(scene).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Reanudar animaciones', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: '/tmp/cashwash-island-mobile.png',
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Girar vista a la derecha', exact: true }).click();
  await page.getByRole('button', { name: 'Girar vista a la derecha', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Girar vista a la derecha', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Restablecer vista', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Girar vista a la derecha', exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: '/tmp/cashwash-island-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Ver isla de noche', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ver isla de día', exact: true })).toBeVisible();
  await page.screenshot({
    path: '/tmp/cashwash-island-night.png',
    fullPage: true,
    animations: 'disabled',
  });
  // A hidden tab must not continue animating, even when playback is enabled.
  await page.getByRole('button', { name: 'Reanudar animaciones', exact: true }).click();
  await expect.poll(motionState).toBe('running');
  // Scrolling the decorative view off screen must also suspend its loops.
  await page.setViewportSize({ width: 390, height: 400 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(motionState).toBe('paused');
  await scene.scrollIntoViewIfNeeded();
  await expect.poll(motionState).toBe('running');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(motionState).toBe('paused');
  await page.evaluate(() => {
    delete (document as unknown as Record<string, unknown>).visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(motionState).toBe('running');
  // The world can be left immediately, and it unmounts instead of running behind forms.
  await page.getByRole('button', { name: 'Girar vista a la izquierda', exact: true }).click();
  await page.getByRole('button', { name: /Cada llegada, un comienzo/ }).click();
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(page.getByLabel('Placa', { exact: true })).toBeVisible();
  await expect(scene).toHaveCount(0);
  await page.getByLabel('Placa', { exact: true }).fill('MUNDO01');
  await expect(page.getByLabel('Placa', { exact: true })).toHaveValue('MUNDO01');
  await page.getByRole('checkbox', { name: /Lavado Isla/ }).check();
  await page
    .getByLabel('Observaciones (opcional)', { exact: true })
    .fill('Conservar esta recepción al visitar la isla');
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(0);
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Tu car wash, en otra dimensión.', exact: true }),
  ).toBeFocused();
  await expect(page.getByRole('button', { name: 'Ver isla de día', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Girar vista a la izquierda', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Girar vista a la izquierda', exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('region', { name: 'Espacio de trabajo', exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');
  await expect(scene).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Espacio de trabajo', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
  await expect(page.getByLabel('Placa', { exact: true })).toHaveValue('MUNDO01');
  await expect(page.getByRole('checkbox', { name: /Lavado Isla/ })).toBeChecked();
  await expect(page.getByLabel('Observaciones (opcional)', { exact: true })).toHaveValue(
    'Conservar esta recepción al visitar la isla',
  );
  // The matching shortcut returns to the same draft, rather than recreating the form.
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await page.getByRole('button', { name: /Cada llegada, un comienzo/ }).click();
  await expect(page.getByLabel('Placa', { exact: true })).toHaveValue('MUNDO01');
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await page.getByRole('button', { name: 'Volver a Recepción', exact: true }).click();
  await expect(page.getByLabel('Observaciones (opcional)', { exact: true })).toHaveValue(
    'Conservar esta recepción al visitar la isla',
  );
  // If a submitted reception finishes during a visit, its result takes priority.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/backend/orders', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  const submission = page.waitForRequest(
    (request) => request.url().endsWith('/api/backend/orders') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Recibir vehículo', exact: true }).click();
  await submission;
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await expect(scene).toBeVisible();
  release();
  await expect(scene).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Detalle de la orden', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('MUNDO01');
  await page.getByRole('button', { name: 'Cerrar detalle', exact: true }).click();
  await page.getByLabel('Buscar placa u orden en el tablero', { exact: true }).fill('MUNDO01');
  await page.getByRole('button', { name: /Mundo CashWash/ }).click();
  await page.getByRole('button', { name: 'Volver a Operación', exact: true }).click();
  await expect(page.getByLabel('Buscar placa u orden en el tablero', { exact: true })).toHaveValue(
    'MUNDO01',
  );
  // Business drafts live in this tab only; the island does not save them in browser storage.
  const stored = await page.evaluate(() =>
    Object.keys(localStorage)
      .map((key) => localStorage.getItem(key))
      .join(' '),
  );
  expect(stored).not.toContain('MUNDO01');
  expect(stored).not.toContain('Conservar esta recepción');
  expect(errors).toEqual([]);
});

test('la pausa funciona cuando el navegador bloquea el almacenamiento', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new DOMException('Almacenamiento bloqueado', 'SecurityError');
    };
    Storage.prototype.setItem = () => {
      throw new DOMException('Almacenamiento bloqueado', 'SecurityError');
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Pausar animaciones', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Reanudar animaciones', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('img', { name: /Miniatura artística 3D/ }).locator('..'),
  ).toHaveAttribute('data-motion', 'paused');
});
