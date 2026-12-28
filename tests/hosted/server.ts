// SPDX-License-Identifier: AGPL-3.0-only
/** The whole hosted service for the browser tests: a real PostgreSQL, the web server and a worker with the real voice. */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '../../scripts/test-setup.ts'
import { startPostgres } from '../../apps/cloud/test/postgres.ts'

const root = join(import.meta.dirname, '../..'), main = join(root, 'apps/cloud/src/main.ts'), postgres = await startPostgres(), files = mkdtempSync(join(tmpdir(), 'audre-hosted-'))
const env = { ...process.env, AUDRE_DATABASE_URL: await postgres.database(), AUDRE_FILES_DIR: files, AUDRE_PORT: '4793', AUDRE_SECRET: 'only for these tests, never anywhere else', AUDRE_ORIGIN: 'http://localhost:4793' }
const run = (...args: string[]) => { const r = spawnSync(process.execPath, [main, ...args], { env, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim() }
run('migrate')
mkdirSync(join(root, 'test-results'), { recursive: true }); writeFileSync(join(root, 'test-results/invites.json'), JSON.stringify(Array.from({ length: 7 }, () => run('invite', '--hours', '1', '--gb', '1'))))
// The web server starts last, so when it answers everything else is up.
const children = [spawn(process.execPath, [main, 'worker'], { env, stdio: 'inherit' }), spawn(process.execPath, [main, 'web'], { env, stdio: 'inherit' })]
let stopping = false
const stop = async () => { if (stopping) return; stopping = true; await Promise.all(children.map(c => c.exitCode !== null ? 0 : new Promise(r => { c.once('exit', r); c.kill('SIGTERM') }))); await postgres.stop(); rmSync(files, { recursive: true, force: true }); process.exit(0) }
process.on('SIGTERM', () => void stop()); process.on('SIGINT', () => void stop())
for (const c of children) c.once('exit', code => { if (!stopping) { console.error(`A hosted process stopped with code ${code}.`); void stop() } })
