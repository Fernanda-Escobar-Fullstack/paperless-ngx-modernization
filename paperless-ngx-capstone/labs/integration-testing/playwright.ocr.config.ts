import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './frontend',
  grep: /ACL ↔ OCR/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: 'list',
  timeout: Number(process.env.OCR_TEST_TIMEOUT_MS ?? 360_000) + 60_000,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4200',
    // API traces can retain Ocp-Apim-Subscription-Key request headers.
    trace: 'off',
  },
})
