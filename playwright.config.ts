import { defineConfig, devices } from '@playwright/test';

// Accessibility checks only. See docs/ACCESSIBILITY_TESTING.md.
const APP_PORT = 3100;
const BACKEND_PORT = 3101;
const backend = `http://127.0.0.1:${BACKEND_PORT}`;

export default defineConfig({
  testDir: './tests/a11y',
  outputDir: './test-results',
  forbidOnly: Boolean(process.env.CI),
  // A violation is not flaky, so a retry would only hide a real problem.
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${APP_PORT}` },
  webServer: [
    {
      command: 'node tests/a11y/backend.mjs',
      url: `${backend}/health`,
      env: { PORT: String(BACKEND_PORT) },
      stderr: 'pipe',
    },
    {
      command: `npm run build && npm start -- -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}/login`,
      timeout: 300_000,
      // These win over .env files, so a developer's real project is never used.
      env: {
        NEXT_PUBLIC_APP_URL: `http://localhost:${APP_PORT}`,
        NEXT_PUBLIC_SUPABASE_URL: backend,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        SESSION_SIGNING_SECRET: 'accessibility-test-signing-secret-only',
        ENCRYPTION_KEY: '0'.repeat(64),
      },
    },
  ],
});
