import { defineConfig } from '@playwright/test';
import { BASE } from './env.ts';

// Usa el Chrome del sistema si CHROME_PATH está definido; si no, el Chromium de Playwright
// (instálalo una vez con `pnpm --filter @openfactory/e2e exec playwright install chromium`).
const executablePath = process.env.CHROME_PATH || undefined;

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE,
    viewport: { width: 1400, height: 900 },
    locale: 'es-ES',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath, args: executablePath ? ['--no-sandbox'] : [] },
  },
  webServer: {
    command: 'node --import tsx ./server.ts',
    url: `${BASE}/status`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
