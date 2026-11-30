import { defineConfig, devices } from '@playwright/test'
import { resolve } from 'node:path'

const uiDirectory = resolve(__dirname, '../../UI')

export default defineConfig({
  testDir: './frontend',
  grep: /UI ↔ Paperless/,
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 3 : 0,
  workers: 2,
  reporter: 'list',
  webServer: [
    {
      port: 4200,
      command: 'npm run start',
      cwd: uiDirectory,
      reuseExistingServer: !process.env.CI,
      timeout: 2 * 60 * 1000,
    },
  ],
  use: {
    baseURL: 'http://localhost:4200',
    storageState: resolve(__dirname, 'test-results/auth.json'),
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium-integration-lab',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
