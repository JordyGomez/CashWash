import { test, expect } from '@playwright/test';

test('interfaz profesional: carga acotada, reposo sin animaciones y movimiento opcional', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Bienvenido de nuevo', exact: true }),
  ).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/Isla Turquesa|Mundo CashWash|Conoce a Nilo/i)).toHaveCount(0);
  const budget = await page.evaluate(() => ({
    javascript: performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.includes('/_next/') && entry.name.includes('.js'))
      .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).decodedBodySize, 0),
    nodes: document.getElementsByTagName('*').length,
    loops: document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState === 'running' &&
          animation.effect?.getTiming().iterations === Infinity,
      ).length,
  }));
  expect(budget.javascript).toBeLessThan(535000);
  expect(budget.nodes).toBeLessThan(200);
  expect(budget.loops).toBe(0);
  await page.screenshot({
    path: '/tmp/cashwash-interface-login.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page
    .getByLabel('Correo o identificador de acceso', { exact: true })
    .fill('borrador@example.test');
  await page.getByRole('button', { name: 'Desactivar animaciones', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  const submit = page.getByRole('button', { name: 'Entrar a mi car wash', exact: true });
  const beforeHover = await submit.boundingBox();
  await submit.hover();
  expect(await submit.boundingBox()).toEqual(beforeHover);
  await expect(page.getByLabel('Correo o identificador de acceso', { exact: true })).toHaveValue(
    'borrador@example.test',
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Activar animaciones', exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  await page.getByRole('button', { name: 'Activar animaciones', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'on');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(
    page.getByRole('button', { name: 'Movimiento reducido del dispositivo', exact: true }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () =>
        document.getAnimations().filter((animation) => animation.playState === 'running').length,
    ),
  ).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }),
  ).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: '/tmp/cashwash-interface-login-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  expect(errors).toEqual([]);
});

test('los efectos no bloquean el acceso cuando el almacenamiento está deshabilitado', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new DOMException('Almacenamiento bloqueado', 'SecurityError');
    };
    Storage.prototype.setItem = () => {
      throw new DOMException('Almacenamiento bloqueado', 'SecurityError');
    };
  });
  await page.goto('/superadmin');
  await expect(
    page.getByRole('heading', { name: 'Administración LosYordis', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Desactivar animaciones', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  await page
    .getByLabel('Correo o identificador de acceso', { exact: true })
    .fill('borrador@example.test');
  await page.getByRole('button', { name: 'Activar animaciones', exact: true }).click();
  await expect(page.getByLabel('Correo o identificador de acceso', { exact: true })).toHaveValue(
    'borrador@example.test',
  );
});
