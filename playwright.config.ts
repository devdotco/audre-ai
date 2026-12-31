// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import { ownTemp } from './scripts/temp.ts'

ownTemp()
// Uses the real voice model. Point AUDRE_MODEL_DIR at an installed copy.
const model = process.env.AUDRE_MODEL_DIR ?? join(import.meta.dirname, '.data/fresh/models/kokoro-v1.0')
// On macOS the server runs with outbound traffic denied, which proves reading works offline.
const offline = process.platform === 'darwin' ? `sandbox-exec -p '(version 1)(allow default)(deny network-outbound (remote ip))(allow network-outbound (remote ip "localhost:*"))' ` : ''
const executablePath = process.env.AUDRE_CHROMIUM
// Each suite has its own server and library, so they can run side by side.
const server = (port: number) => ({ command: `${offline}node apps/server/src/main.ts`, url: `http://localhost:${port}/api/v1/health`, reuseExistingServer: false,
  env: { AUDRE_PORT: String(port), AUDRE_DATA_DIR: mkdtempSync(join(tmpdir(), 'audre-e2e-')), AUDRE_MODEL_DIR: model } })
export default defineConfig({
  testDir: 'tests/e2e', workers: 4, timeout: 60_000, reporter: 'list',
  use: { actionTimeout: 6_000, trace: 'retain-on-failure', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'], ...(executablePath ? { executablePath } : {}) } },
  projects: [
    { name: 'reader', testMatch: 'reader.spec.ts', use: { baseURL: 'http://localhost:4791' } },
    { name: 'stream', testMatch: 'stream.spec.ts', fullyParallel: true, use: { serviceWorkers: 'block', baseURL: 'http://localhost:4791' } },
    { name: 'accessibility', testMatch: 'accessibility.spec.ts', fullyParallel: true, use: { baseURL: 'http://localhost:4792' } },
  ],
  webServer: [server(4791), server(4792)],
})
