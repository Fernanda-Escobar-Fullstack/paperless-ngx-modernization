import { defineConfig, devices } from '@playwright/test'
import { resolve } from 'node:path'

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
const managedUi = process.env.E2E_MANAGED_UI !== 'false'
const browserEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('E2E_')),
)

export default defineConfig({
  testDir: './e2e',
  globalSetup: './support/global-setup.ts',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0, // These scenarios create/delete real test data; retries could duplicate uploads.
  workers: 1,
  timeout: 15 * 60 * 1000,
  expect: { timeout: 30_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'results/report', open: 'never' }],
  ],
  outputDir: 'results/test-results',
  ...(managedUi ? {
    webServer: [{
      command: 'npm run dev -- --host 127.0.0.1 --port 5173',
      cwd: resolve(__dirname, '../../paperless-ui'),
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        ...browserEnvironment,
        VITE_DEMO_MODE: 'false',
        VITE_AUTH_ENABLED: 'true',
        VITE_PAPERLESS_API_BASE: 'http://localhost:8085/api',
        VITE_SEARCH_API_BASE: 'http://localhost:8085/v1/search',
        VITE_OCR_API_BASE: 'http://localhost:8085/v1/ocr',
        VITE_KEYCLOAK_URL: 'http://localhost:8080',
      },
    }],
  } : {}),
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    headless: true,
    launchOptions: { env: browserEnvironment },
    trace: 'off', // Traces can retain authorization headers from authenticated API calls.
    screenshot: 'off',
    video: 'off',
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
  },
})
