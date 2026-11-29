import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

async function activateFounder(page: Page) {
  const founder = await (await page.request.post('http://127.0.0.1:3101/__test/founder', { data: { email: 'yordilewis@gmail.com' } })).json();
  await page.goto('/superadmin/activar');
  await page.getByLabel('Correo fundador', { exact: true }).fill(founder.email);
  await page.getByLabel('Código privado de activación', { exact: true }).fill(founder.invitationCode);
  await page.getByRole('button', { name: 'Configurar mi acceso', exact: true }).click();
  await expect(page.getByLabel('Tu nueva contraseña', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Código del autenticador', { exact: true })).toHaveCount(0);
  const secret = 'Contraseña privada del segundo fundador 2026';
  await page.getByLabel('Tu nueva contraseña', { exact: true }).fill(secret);
  await page.getByLabel('Confirmar tu contraseña', { exact: true }).fill(secret);
  await page.getByRole('button', { name: 'Activar mi superadmin', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas y licencias', exact: true })).toBeVisible();
}
const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

test('alta propia pendiente, prueba gratis, aviso de pago y empresa creada para un cliente', async ({ page, browser }) => {
  const owner = await browser.newPage();
  const ownerEmail = randomUUID() + '@example.test', name = 'Autoservicio ' + randomUUID().slice(0, 6);
  const password = 'Frase de acceso del propietario 2026';
  // A. El cliente crea su empresa: queda pendiente y sin prueba automática.
  await owner.goto('/');
  await owner.getByRole('button', { name: 'Quiero crear mi empresa', exact: true }).click();
  await owner.getByLabel('Nombre de tu car wash', { exact: true }).fill(name);
  await owner.getByLabel('Tu nombre', { exact: true }).fill('Dueña autoservicio');
  await owner.getByLabel('Correo electrónico', { exact: true }).fill(ownerEmail);
  await owner.getByLabel('Contraseña', { exact: true }).fill(password);
  await owner.getByRole('checkbox', { name: /Acepto los Términos y condiciones/ }).check();
  await owner.getByRole('button', { name: 'Crear mi empresa', exact: true }).click();
  await expect(owner.getByText(/pendiente de activación por LosYordis/)).toBeVisible();

  await activateFounder(page);
  await page.getByLabel('Mostrar empresas', { exact: true }).selectOption('pending');
  await page.getByRole('button', { name: 'Otorgar prueba gratis a ' + name, exact: true }).click();
  const trial = page.getByRole('region', { name: 'Otorgar prueba gratis a ' + name, exact: true });
  await trial.getByLabel('Duración', { exact: true }).selectOption('14');
  await trial.getByLabel('Motivo de autorización', { exact: true }).fill('Prueba aprobada tras llamada con el cliente');
  await trial.getByRole('button', { name: 'Otorgar prueba gratis', exact: true }).click();
  await expect(page.getByText('Prueba gratis otorgada a ' + name + '. Vence sola al terminar el plazo.', { exact: true })).toBeVisible();

  // Contrato con pago en tres días: el propietario ve el aviso discreto, una sola vez.
  await page.getByLabel('Mostrar empresas', { exact: true }).selectOption('all');
  await page.getByRole('button', { name: 'Gestionar licencia de ' + name, exact: true }).click();
  await page.getByLabel('Estado de licencia', { exact: true }).selectOption('ACTIVE');
  await page.getByLabel('Período contratado', { exact: true }).selectOption('QUARTERLY');
  await page.getByLabel('Precio acordado por período (opcional)', { exact: true }).fill('3500.00');
  await page.getByLabel('Vencimiento de licencia', { exact: true }).fill(local(new Date(Date.now() + 40 * 86400000)));
  await page.getByLabel('Próxima fecha de pago (opcional)', { exact: true }).fill(local(new Date(Date.now() + 3 * 86400000 + 3600000)));
  await page.getByLabel('Motivo o referencia de autorización', { exact: true }).fill('Contrato trimestral firmado por el cliente');
  await page.getByRole('button', { name: 'Guardar licencia', exact: true }).click();
  await expect(page.getByText('Licencia actualizada y autorización auditada.', { exact: true })).toBeVisible();

  await owner.reload();
  const notice = owner.getByRole('status', { name: 'Aviso de suscripción' });
  await expect(notice).toBeVisible();
  await expect(notice.getByText('Tu próximo pago se acerca', { exact: true })).toBeVisible();
  await owner.screenshot({ path: '/tmp/cashwash-payment-notice.png', animations: 'disabled' });
  await notice.getByRole('button', { name: 'Ver mi suscripción', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Mi licencia', exact: true })).toBeVisible();
  await expect(owner.getByText('Próxima fecha de pago', { exact: true })).toBeVisible();
  await expect(owner.getByText('Fecha acordada con LosYordis', { exact: false })).toBeVisible();
  await expect(owner.getByText('Trimestral', { exact: true })).toBeVisible();
  await expect(owner.getByText(/Manual: se renueva al registrar el pago/)).toBeVisible();
  await owner.reload();
  await expect(owner.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await owner.waitForTimeout(1600);
  await expect(owner.getByRole('status', { name: 'Aviso de suscripción' }), 'no reaparece en la misma etapa').toHaveCount(0);

  // Modo soporte: LosYordis entra al panel del cliente sin indicador visible para el cliente (0.17).
  await page.getByRole('button', { name: 'Entrar al panel de ' + name, exact: true }).click();
  const support = page.getByRole('region', { name: 'Entrar al panel de ' + name, exact: true });
  await support.getByLabel('Motivo del acceso', { exact: true }).fill('La dueña pidió ayuda para registrar un cobro');
  await support.getByRole('button', { name: 'Entrar en modo soporte', exact: true }).click();
  await expect(page.getByText(/Modo soporte/).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  // Las estadísticas viven en Reportes; el panel principal es el Kanban.
  await page.getByRole('button', { name: 'Reportes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Resumen de hoy' })).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: '/tmp/cashwash-support-mode.png', animations: 'disabled' });
  // La búsqueda general ya no está en el panel de clientes.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Búsqueda rápida' })).toHaveCount(0);
  // El cliente no ve ningún indicador de presencia mientras soporte está dentro.
  await owner.reload();
  await expect(owner.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'LosYordis está revisando tu panel', exact: true })).toHaveCount(0);
  await expect(owner.getByText(/Modo soporte|revisando tu panel/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Salir del modo soporte', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas y licencias', exact: true })).toBeVisible();
  await owner.reload();
  await expect(owner.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'LosYordis está revisando tu panel', exact: true })).toHaveCount(0);
  // El historial de accesos de soporte es interno: el cliente no lo ve en Configuración.
  await owner.getByRole('button', { name: 'Configuración', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Accesos de soporte de LosYordis', exact: true })).toHaveCount(0);
  await expect(owner.getByText(/La dueña pidió ayuda para registrar un cobro/)).toHaveCount(0);

  // Términos públicos y novedades en lenguaje sencillo, una sola vez.
  const terms = await browser.newPage();
  await terms.goto('/terminos');
  await expect(terms.getByRole('heading', { name: 'Términos y condiciones', exact: true })).toBeVisible();
  await expect(terms.getByRole('heading', { name: '7. Soporte y acceso de LosYordis a la cuenta' })).toBeVisible();
  await terms.close();
  await page.request.post('http://127.0.0.1:3101/__test/reset-notices', { data: { email: ownerEmail } });
  await owner.reload();
  // La ventana muestra la versión más reciente primero; su título cambia en cada publicación.
  await expect(owner.getByRole('dialog').filter({ hasText: 'Mejoramos CashWash. Esto es lo nuevo para ti' })).toBeVisible();
  await expect(owner.getByText('Resumen de hoy en Operación', { exact: true })).toBeVisible();
  await owner.screenshot({ path: '/tmp/cashwash-whats-new.png', animations: 'disabled' });
  await owner.getByRole('button', { name: 'Entendido', exact: true }).click();
  await owner.reload();
  await expect(owner.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await owner.waitForTimeout(800);
  await expect(owner.getByRole('button', { name: 'Entendido', exact: true })).toHaveCount(0);

  // Teléfono: el aviso y el superadmin caben sin desplazamiento horizontal.
  await owner.setViewportSize({ width: 390, height: 844 });
  expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // B. LosYordis crea la empresa para un cliente y le entrega un acceso de un solo uso.
  const clientEmail = randomUUID() + '@example.test', clientName = 'Asistida ' + randomUUID().slice(0, 6);
  await page.getByRole('button', { name: 'Crear empresa para cliente', exact: true }).click();
  const create = page.getByRole('region', { name: 'Crear empresa para cliente', exact: true });
  await create.getByLabel('Nombre comercial del negocio', { exact: true }).fill(clientName);
  await create.getByLabel('Nombre del propietario', { exact: true }).fill('Cliente asistido');
  await create.getByLabel('Correo del propietario para la empresa', { exact: true }).fill(clientEmail);
  await create.getByLabel('Motivo o referencia del alta', { exact: true }).fill('Alta asistida solicitada por teléfono');
  await create.getByRole('button', { name: 'Crear empresa y generar acceso', exact: true }).click();
  const code = await page.getByLabel('Código de acceso del propietario', { exact: true }).inputValue();
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await page.getByRole('button', { name: 'Ya entregué el código', exact: true }).click();
  const client = await browser.newPage();
  await client.goto('/');
  await client.getByRole('button', { name: 'LosYordis creó mi empresa', exact: true }).click();
  await client.getByLabel('Código de acceso', { exact: true }).fill(code);
  await client.getByLabel('Correo electrónico', { exact: true }).fill(clientEmail);
  await client.getByLabel('Contraseña', { exact: true }).fill('Frase elegida por el cliente 2026');
  await client.getByRole('checkbox', { name: /Acepto los Términos y condiciones/ }).check();
  await client.getByRole('button', { name: 'Activar mi acceso', exact: true }).click();
  await expect(client.getByText(/pendiente de activación por LosYordis/)).toBeVisible();

  // Eliminar la empresa asistida: datos archivados, registro visible y acceso revocado.
  await page.getByRole('button', { name: 'Eliminar empresa ' + clientName, exact: true }).click();
  const remove = page.getByRole('region', { name: 'Eliminar ' + clientName, exact: true });
  await remove.getByLabel('Motivo de la eliminación', { exact: true }).fill('El cliente pidió cerrar la cuenta por escrito');
  await remove.getByLabel('Escribe «' + clientName + '» para confirmar', { exact: true }).fill(clientName);
  await remove.getByRole('button', { name: 'Eliminar empresa', exact: true }).click();
  await remove.getByRole('button', { name: 'Sí, continuar', exact: true }).click();
  await expect(page.getByText(clientName + ' fue eliminada. Sus datos quedaron archivados y la eliminación registrada.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Eliminar empresa ' + clientName, exact: true })).toHaveCount(0);
  await page.getByLabel('Mostrar empresas', { exact: true }).selectOption('deleted');
  await page.getByRole('button', { name: 'Ver registro de eliminación de ' + clientName, exact: true }).click();
  const record = page.getByRole('note', { name: 'Registro de eliminación' });
  await expect(record.getByText(/Empresa eliminada el/)).toBeVisible();
  await expect(record.getByText(/El cliente pidió cerrar la cuenta por escrito/)).toBeVisible();
  const download = page.waitForEvent('download');
  await record.getByRole('button', { name: 'Descargar copia de los datos', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^cashwash-archivo-.*\.json$/);
  await page.getByLabel('Mostrar empresas', { exact: true }).selectOption('all');
  await client.reload();
  await expect(client.getByRole('button', { name: 'Entrar a mi car wash' })).toBeVisible();

  // Pestañas del superadmin: resumen, recordatorios e ingresos.
  await page.getByRole('button', { name: 'Resumen', exact: true }).click();
  await expect(page.getByText('Pendientes de aprobación', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Recordatorios', exact: true }).click();
  await expect(page.getByText(/No hay proveedor de correo configurado/)).toBeVisible();
  await page.getByRole('button', { name: 'Ingresos y reparto', exact: true }).click();
  await expect(page.getByText('Yordi Gómez', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Auditoría', exact: true }).click();
  await expect(page.getByText('Empresa creada para cliente', { exact: true }).first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/cashwash-superadmin-mobile.png', fullPage: false, animations: 'disabled' });
  await owner.close();
  await client.close();
});

test('un propietario que no aceptó los términos debe aceptarlos antes de continuar', async ({ page }) => {
  const email = randomUUID() + '@example.test', password = 'Frase de acceso sin términos 2026';
  const { invitationCode } = await (await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email } })).json();
  // Alta directa por la API, sin la casilla de la web: la aceptación queda pendiente.
  const registered = await page.request.post('/api/backend/auth/register', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: { email, password, businessName: 'Sin términos', ownerName: 'Dueño', invitationCode },
  });
  expect(registered.status()).toBe(201);
  await page.goto('/');
  await page.getByLabel('Correo o identificador de acceso', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  const gate = page.getByRole('dialog', { name: 'Términos y condiciones de CashWash', exact: true });
  await expect(gate).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(gate).toBeVisible();
  const accept = gate.getByRole('button', { name: 'Aceptar y continuar', exact: true });
  await expect(accept).toBeDisabled();
  await page.screenshot({ path: '/tmp/cashwash-terms-gate.png', animations: 'disabled' });
  await gate.getByRole('checkbox', { name: /He leído y acepto/ }).check();
  await accept.click();
  await expect(gate).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Términos y condiciones de CashWash', exact: true })).toHaveCount(0);
});

test('al llegar la fecha de vencimiento el sistema se bloquea solo y se puede consultar en modo lectura', async ({ page }) => {
  const email = randomUUID() + '@example.test', password = 'Frase de acceso con licencia vencida 2026';
  const { invitationCode } = await (await page.request.post('http://127.0.0.1:3101/__test/invitation', { data: { email } })).json();
  const registered = await page.request.post('/api/backend/auth/register', {
    headers: { origin: 'http://127.0.0.1:3100' },
    data: { email, password, businessName: 'Vence en pantalla', ownerName: 'Dueña', invitationCode, acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  await page.goto('/');
  await page.getByLabel('Correo o identificador de acceso', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar a mi car wash', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // Nadie marca la licencia como vencida: basta con que pase la fecha.
  expect((await (await page.request.post('http://127.0.0.1:3101/__test/expire-license', { data: { email } })).json()).ok).toBe(true);
  await page.reload();
  const lock = page.getByRole('alertdialog', { name: 'Tu licencia de CashWash venció', exact: true });
  await expect(lock).toBeVisible();
  await expect(lock.getByText(/no se pueden recibir vehículos, cobrar ni hacer cambios/)).toBeVisible();
  await expect(lock.getByRole('button', { name: 'Ver mi licencia y pagos' })).toBeVisible();
  await page.screenshot({ path: '/tmp/cashwash-license-lock.png', animations: 'disabled' });
  await lock.getByRole('button', { name: 'Consultar mi historial (solo lectura)' }).click();
  await expect(lock).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Tu operación, en orden', exact: true })).toBeVisible();
});
