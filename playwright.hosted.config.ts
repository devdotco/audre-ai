// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import { ownTemp } from './scripts/temp.ts'

ownTemp()
// Needs PostgreSQL's programs on this computer and an installed voice model.
const executablePath = process.env.AUDRE_CHROMIUM
export default defineConfig({
  testDir: 'tests/hosted', outputDir: 'test-results/hosted', workers: 3, fullyParallel: true, timeout: 60_000, reporter: 'list',
  use: { baseURL: 'http://localhost:4793', actionTimeout: 6_000, trace: 'retain-on-failure', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'], ...(executablePath ? { executablePath } : {}) } },
  webServer: { command: 'exec node tests/hosted/server.ts', url: 'http://localhost:4793/api/v1/ready', timeout: 60_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
    env: { AUDRE_MODEL_DIR: process.env.AUDRE_MODEL_DIR ?? join(import.meta.dirname, '.data/fresh/models/kokoro-v1.0') } },
})
