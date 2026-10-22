import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
export default defineConfig({
  testDir: './tests/web',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    viewport: { width: 1440, height: 1000 },
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
        (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    },
  },
  webServer: [
    {
      command: 'node --import tsx scripts/start-test-api.ts',
      url: 'http://127.0.0.1:3101/health',
      timeout: 60000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
    },
    {
      command:
        'node node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 3100',
      url: 'http://127.0.0.1:3100',
      timeout: 60000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
      env: {
        CASHWASH_API_ORIGIN: 'http://127.0.0.1:3101',
        WEB_ORIGIN: 'http://127.0.0.1:3100',
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
