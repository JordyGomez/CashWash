import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';

const label = process.argv[2] ?? 'current';
const cpuSlowdown = Number(process.argv[3] ?? 1);
if (!/^[a-z0-9-]{1,40}$/.test(label) || ![1, 4].includes(cpuSlowdown))
  throw new Error('Usage: npm run measure:web -- <label: a-z, 0-9, hyphen> [1|4]');
const base = 'http://127.0.0.1:3100';
// Refuse existing listeners: this measurement may only use its own ephemeral database.
for (const port of [3100, 3101]) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () =>
      reject(new Error(`Port ${port} is already in use; stop the local test servers first`)),
    );
    probe.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => probe.close(resolve));
}
await mkdir('.local', { recursive: true });
const processes = [
  spawn(process.execPath, ['--import', 'tsx', 'scripts/start-test-api.ts'], { stdio: 'ignore' }),
  spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'start',
      'apps/web',
      '--hostname',
      '127.0.0.1',
      '--port',
      '3100',
    ],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        CASHWASH_API_ORIGIN: 'http://127.0.0.1:3101',
        WEB_ORIGIN: base,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ),
];
let browser;
async function ready(url) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (processes.some((child) => child.exitCode !== null))
      throw new Error('An isolated test server exited before it was ready');
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Test servers did not become ready');
}
try {
  await Promise.all([ready(base), ready('http://127.0.0.1:3101/health')]);
  browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'es-DO' });
  if (cpuSlowdown !== 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown });
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__cwPerf = { lcp: 0, loginReady: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__cwPerf.lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    const observer = new MutationObserver(() => {
      if (document.querySelector('input[name="email"]') && !window.__cwPerf.loginReady)
        window.__cwPerf.loginReady = performance.now();
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  await page.goto(base);
  await expect(
    page.getByRole('heading', { name: 'Bienvenido de nuevo', exact: true }),
  ).toBeVisible();
  await page.waitForLoadState('networkidle');
  const login = await page.evaluate(() => {
    const js = performance
      .getEntriesByType('resource')
      .filter((e) => e.name.includes('/_next/') && e.name.includes('.js'));
    return {
      ...window.__cwPerf,
      jsDecodedBytes: js.reduce((sum, e) => sum + e.decodedBodySize, 0),
      jsTransferredBytes: js.reduce((sum, e) => sum + e.encodedBodySize, 0),
      jsRequests: js.length,
      domNodes: document.getElementsByTagName('*').length,
      idleAnimations: document
        .getAnimations()
        .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity)
        .length,
    };
  });
  const email = randomUUID() + '@example.test';
  const fixture = await page.request.post('http://127.0.0.1:3101/__test/invitation', {
    data: { email },
  });
  const { invitationCode } = await fixture.json();
  await page.getByRole('button', { name: 'Tengo una invitación', exact: true }).click();
  await page.getByLabel('Código de invitación', { exact: true }).fill(invitationCode);
  await page.getByLabel('Nombre de tu car wash', { exact: true }).fill('CashWash · Medición local');
  await page.getByLabel('Tu nombre', { exact: true }).fill('Propietario');
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill('Contraseña temporal de prueba ' + randomUUID());
  await page.getByRole('checkbox', { name: /Acepto los Términos y condiciones/ }).check();
  await page.getByRole('button', { name: 'Activar mi empresa', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Tu operación, en orden', exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.__cwSwitch = { target: '', clicked: 0, ready: 0, painted: 0 };
    document.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('nav button'))
          window.__cwSwitch.clicked = performance.now();
      },
      true,
    );
    new MutationObserver(() => {
      const sample = window.__cwSwitch;
      if (
        sample.clicked &&
        !sample.ready &&
        document.querySelector('#main h1')?.textContent === sample.target
      ) {
        sample.ready = performance.now();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            sample.painted = performance.now();
          }),
        );
      }
    }).observe(document.querySelector('#main'), {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  const switches = [];
  for (const [name, heading] of [
    ['Servicios', 'Servicios que hacen la diferencia'],
    ['Recepción', 'Recibir un vehículo'],
    ['Operación', 'Tu operación, en orden'],
    ['Servicios', 'Servicios que hacen la diferencia'],
    ['Recepción', 'Recibir un vehículo'],
    ['Operación', 'Tu operación, en orden'],
  ]) {
    const start = performance.now();
    await page.evaluate((target) => {
      window.__cwSwitch = { target, clicked: 0, ready: 0, painted: 0 };
    }, heading);
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.waitForFunction(() => window.__cwSwitch.painted > 0);
    const sample = await page.evaluate(() => ({
      domMs: window.__cwSwitch.ready - window.__cwSwitch.clicked,
      paintedMs: window.__cwSwitch.painted - window.__cwSwitch.clicked,
    }));
    switches.push({
      view: name,
      playwrightMs: Math.round((performance.now() - start) * 10) / 10,
      ...sample,
    });
  }
  await page.screenshot({
    path: `/tmp/cashwash-${label}-board.png`,
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Usar tema oscuro', exact: true }).click();
  await page.screenshot({
    path: `/tmp/cashwash-${label}-dark.png`,
    fullPage: true,
    animations: 'disabled',
  });
  const result = {
    label,
    measuredAt: new Date().toISOString(),
    cpuSlowdown,
    environment:
      'Local production build, Chromium, desktop 1440x1000. DOM and double-rAF measurements start at the click event; Playwright wall time is separate. No production or throttled-network claim.',
    login,
    switches,
    browserErrors: errors,
  };
  await writeFile(`.local/interface-${label}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (browser) await browser.close();
  for (const child of processes) child.kill('SIGTERM');
  await Promise.all(
    processes.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null) resolve();
          else {
            child.once('exit', resolve);
            setTimeout(() => {
              child.kill('SIGKILL');
              resolve();
            }, 5000).unref();
          }
        }),
    ),
  );
}
