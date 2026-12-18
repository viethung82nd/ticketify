import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { DEMO } from '../../api/prisma/demo/config';

/**
 * The portfolio demo (docs/development/demo.md), separate from the e2e suite: real user journeys
 * against a real API, worker and web build, on the demo database (`pnpm demo:restore` first).
 *
 * Two projects run the same scenarios:
 * - `run`: fast, no video, no captions — checks that every journey still works;
 * - `record`: 1920 × 1080 video with captions and a visible cursor, then the demo reporter
 *   converts and joins the clips (ffmpeg) and writes the manifest.
 *
 * No payment gateway is configured: the API runs without SePay settings, so online payment
 * answers 503 PAYMENT_NOT_CONFIGURED and the demo confirms bookings the other real way, at the
 * counter (POS cash sale).
 */
export const API_URL = `http://localhost:${DEMO.apiPort}`;
export const WEB_URL = `http://localhost:${DEMO.webPort}`;
export const OUTPUT_DIR = resolve(
  process.env.DEMO_OUTPUT_DIR ?? resolve(import.meta.dirname, '../../../artifacts/demo-output'),
);

/** API and worker settings. Every secret is a demo-only constant, valid only on the demo database. */
const SERVER_ENV = {
  NODE_ENV: 'development',
  PORT: String(DEMO.apiPort),
  LOG_LEVEL: 'info',
  CORS_ORIGINS: WEB_URL,
  TRUST_PROXY: 'false',
  DATABASE_URL: DEMO.databaseUrl,
  REDIS_URL: DEMO.redisUrl,
  JWT_ACCESS_SECRET: 'demo-only-access-secret-0123456789abcdef',
  TICKET_QR_SECRET: 'demo-only-ticket-qr-secret-0123456789abcdef',
  S3_ENDPOINT: DEMO.s3.endpoint,
  S3_ACCESS_KEY: DEMO.s3.accessKey,
  S3_SECRET_KEY: DEMO.s3.secretKey,
  S3_BUCKET: DEMO.s3.bucket,
  S3_FORCE_PATH_STYLE: 'true',
  SMTP_HOST: DEMO.smtp.host,
  SMTP_PORT: DEMO.smtp.port,
  SMTP_FROM: 'Ticketify Demo <no-reply@ticketify.local>',
  HOLD_TTL_SECONDS: String(DEMO.holdTtlSeconds),
  PAYMENT_GRACE_SECONDS: '0',
  // Scenarios sign the same seeded accounts in several times within one run.
  LOGIN_RATE_LIMIT_MAX: '100',
};

const servers = resolve(import.meta.dirname);

export default defineConfig({
  testDir: './scenarios',
  // One journey at a time, in file order: they share one database.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60_000,
  expect: { timeout: 15_000 },
  outputDir: resolve(OUTPUT_DIR, 'playwright'),
  reporter: [['list'], ['./support/demo-reporter.ts', { outputDir: OUTPUT_DIR }]],
  use: {
    baseURL: WEB_URL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: 1920, height: 1080 },
    launchOptions: process.env.E2E_CHROMIUM_PATH
      ? { executablePath: process.env.E2E_CHROMIUM_PATH }
      : {},
  },
  projects: [
    { name: 'run', metadata: { record: false } },
    { name: 'record', metadata: { record: true } },
  ],
  webServer: [
    {
      // cwd has no .env above it, so nothing from the dev .env (real SePay keys) leaks in.
      command: 'node ../../api/dist/main.js',
      cwd: servers,
      url: `${API_URL}/health`,
      env: SERVER_ENV,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node ../../api/dist/main.worker.js',
      cwd: servers,
      wait: { stdout: /Worker started/ },
      env: SERVER_ENV,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // Its own build: the API URL is fixed at build time.
      command:
        'pnpm exec vite build --outDir dist-demo --emptyOutDir --logLevel warn && ' +
        `pnpm exec vite preview --outDir dist-demo --port ${DEMO.webPort} --strictPort`,
      cwd: resolve(servers, '..'),
      url: WEB_URL,
      env: { VITE_API_URL: API_URL, NODE_ENV: 'production' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
