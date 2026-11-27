import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function hasPlaywrightChromium() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const msPlaywrightDir = path.join(localAppData, 'ms-playwright');
  if (!fs.existsSync(msPlaywrightDir)) return false;
  return fs.readdirSync(msPlaywrightDir).some((entry) => entry.startsWith('chromium-'));
}

const useSystemChromeFallback = !hasPlaywrightChromium();

export default defineConfig({
  testDir: path.join(__dirname, 'specs'),
  timeout: 30000,
  expect: {
    timeout: 5000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(__dirname, 'test-results', 'results.json') }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1280, height: 720 },
    actionTimeout: 10000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(useSystemChromeFallback ? { channel: 'chrome' } : {}),
  },
  webServer: {
    command: 'node ../../frontend/node_modules/vite/bin/vite.js ../../frontend --host 127.0.0.1 --port 4173 --strictPort',
    cwd: __dirname,
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
