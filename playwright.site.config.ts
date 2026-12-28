// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@playwright/test'

// Tests the built website. Run "pnpm build:site" first.
const executablePath = process.env.AUDRE_CHROMIUM
export default defineConfig({
  testDir: 'tests/site', outputDir: 'test-results/site', workers: 4, fullyParallel: true, timeout: 30_000, reporter: 'list',
  use: { baseURL: 'http://localhost:4793', actionTimeout: 6_000, launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'], ...(executablePath ? { executablePath } : {}) } },
  webServer: { command: 'node apps/marketing/scripts/serve.ts 4793', url: 'http://localhost:4793', reuseExistingServer: false },
})
