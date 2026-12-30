// SPDX-License-Identifier: AGPL-3.0-only
/** The whole hosted service for the browser tests: a real PostgreSQL, the web server and a worker with the real voice. */
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '../../scripts/test-setup.ts'
import { startBilling } from '../../apps/billing/test/stand-in.ts'
import { startPostgres } from '../../apps/cloud/test/postgres.ts'
import { startMail } from '../../apps/cloud/test/smtp.ts'

const root = join(import.meta.dirname, '../..'), main = join(root, 'apps/cloud/src/main.ts'), postgres = await startPostgres(), files = mkdtempSync(join(tmpdir(), 'audre-hosted-'))
const env = { ...process.env, AUDRE_DATABASE_URL: await postgres.database(), AUDRE_FILES_DIR: files, AUDRE_PORT: '4793', AUDRE_SECRET: 'only for these tests, never anywhere else', AUDRE_ORIGIN: 'http://localhost:4793' }
// Real mail and billing code, talking to stand-ins for the mail server and for Stripe.
const box = join(root, 'test-results/mail.jsonl'), TOKEN = 'only-for-these-tests-0123456789abcdef'; mkdirSync(join(root, 'test-results'), { recursive: true }); writeFileSync(box, '')
const mail = await startMail(m => appendFileSync(box, `${JSON.stringify(m)}\n`)), stopBilling = await startBilling(4795, TOKEN, 'http://localhost:4793/#/settings')
Object.assign(env, { AUDRE_SMTP_URL: mail.url, AUDRE_MAIL_FROM: 'Audre <hello@localhost>', AUDRE_BILLING_URL: 'http://127.0.0.1:4795', AUDRE_BILLING_TOKEN: TOKEN, AUDRE_NOTICE_SECONDS: '0.5', AUDRE_LEAKED_PASSWORDS: 'off', AUDRE_SIGNUP: '1', AUDRE_TERMS_URL: 'https://example.com/terms', AUDRE_PRIVACY_URL: 'https://example.com/privacy', AUDRE_TERMS_VERSION: 'test-1' })
const run = (...args: string[]) => { const r = spawnSync(process.execPath, [main, ...args], { env, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim() }
run('migrate')
// So that a test can use the operator's commands.
writeFileSync(join(root, 'test-results/operator.json'), JSON.stringify(Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('AUDRE_')))))
mkdirSync(join(root, 'test-results'), { recursive: true }); writeFileSync(join(root, 'test-results/invites.json'), JSON.stringify(Array.from({ length: 20 }, () => run('invite', '--hours', '1', '--gb', '1'))))
// The web server starts last, so when it answers everything else is up.
const children = [spawn(process.execPath, [main, 'worker'], { env, stdio: 'inherit' }), spawn(process.execPath, [main, 'web'], { env, stdio: 'inherit' })]
let stopping = false
const stop = async () => { if (stopping) return; stopping = true; await Promise.all(children.map(c => c.exitCode !== null ? 0 : new Promise(r => { c.once('exit', r); c.kill('SIGTERM') }))); await stopBilling(); await postgres.stop(); rmSync(files, { recursive: true, force: true }); process.exit(0) }
process.on('SIGTERM', () => void stop()); process.on('SIGINT', () => void stop())
for (const c of children) c.once('exit', code => { if (!stopping) { console.error(`A hosted process stopped with code ${code}.`); void stop() } })
