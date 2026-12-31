import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadRootEnv(): void {
  const envPath = resolve(__dirname, '../../.env');
  let raw: string;
  try {
    raw = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    process.env[key] ??= value;
  }
}

loadRootEnv();

function canonicalizeBaseUrl(raw: string): string {
  const url = new URL(raw);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString().replace(/\/$/, '');
}

const BASE_URL = canonicalizeBaseUrl(process.env['E2E_BASE_URL'] ?? 'http://localhost:3000');
process.env['E2E_BASE_URL'] = BASE_URL;
// Das Mandantenportal hat im Betrieb und in CI eine eigene Adresse mit eigenem Host
// (tests/helpers/adressen.ts); ohne Angabe bedient ein Server beide.
process.env['E2E_PORTAL_BASE_URL'] = (process.env['E2E_PORTAL_BASE_URL'] || BASE_URL).replace(
  /\/$/,
  '',
);

export default defineConfig({
  testDir: './tests',
  timeout: 60_000, // Increased from 30s for CI stability
  expect: { timeout: 10_000 }, // Increased from 5s for CI stability
  fullyParallel: false, // Auth-Tests sequenziell (nur 1 Admin-Account)
  forbidOnly: !!process.env['CI'],
  // Keine Wiederholungen: ein erst im zweiten oder dritten Versuch bestandener
  // Test darf den Lauf nicht grün melden (Guard: scripts/check-paranoid-e2e.mjs).
  // failOnFlakyTests wäre gleichwertig, ist für den Discovery-Guard aber nicht
  // sichtbar (Playwright 1.60 reicht es nicht an Reporter weiter).
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000, // Increased from 10s for CI stability
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
