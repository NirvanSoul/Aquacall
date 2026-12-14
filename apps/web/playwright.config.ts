import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// E2E against the real Axum server serving the built frontend, with a fresh
// throwaway data directory. Run `npm run build` first.
const dataDir = mkdtempSync(join(tmpdir(), 'callreview-e2e-'))
const PORT = Number(process.env.E2E_PORT) || 8799

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
  },
  // npx playwright test --project=brave|chromium (target: Chromium-based browsers only)
  // Branded channels use the locally installed browser (biblia T13).
  projects: [
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome', launchOptions: { executablePath: process.env.CHROME_PATH } } },
    { name: 'msedge', use: { browserName: 'chromium', channel: 'msedge', launchOptions: { executablePath: process.env.EDGE_PATH } } },
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } } },
    {
      name: 'brave',
      use: {
        browserName: 'chromium',
        launchOptions: {
          executablePath: process.env.BRAVE_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
          args: ['--autoplay-policy=no-user-gesture-required'],
        },
      },
    },
  ],
  webServer: {
    command: 'cargo run -q -p api',
    cwd: '../..',
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    env: { CALLREVIEW_DATA_DIR: dataDir, CALLREVIEW_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 180_000,
  },
})
