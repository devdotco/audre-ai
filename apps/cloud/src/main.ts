#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { KokoroProvider, ModelStore } from '@audre/kokoro'
import { findFfmpeg } from '@audre/narration'
import { SOURCE_URL, VERSION } from '@audre/server'
import { Accounts, Allowances, createCloud, Database, FileStore, Jobs, Ledger, month, S3Store, Seal, smtp, Store, Worker } from './index.ts'

const HELP = `Audre hosted service

  web                                   serve people (AUDRE_ORIGIN, AUDRE_PORT)
  worker                                open files and make speech
  migrate                               prepare the database
  invite [email] --hours 5 --gb 2       make an invitation link
  reset <email>                         make a one-hour password link
  disable <email>    enable <email>     lock or unlock an account, and sign it out
  two-step-off <email>                  for someone who lost their phone and their recovery codes
  stats                                 totals only, never names or content

Needs AUDRE_DATABASE_URL and either AUDRE_FILES_DIR or AUDRE_S3_ENDPOINT, _BUCKET, _REGION, _KEY and _SECRET.
AUDRE_SECRET, 32 characters or more, turns on two-step sign-in. Keep it: without it those accounts cannot sign in.
AUDRE_SMTP_URL and AUDRE_MAIL_FROM let it send email, so people can reset passwords themselves.
AUDRE_SIGNUP=1 lets anyone join. It needs email, and AUDRE_TERMS_URL, AUDRE_PRIVACY_URL and AUDRE_TERMS_VERSION.
AUDRE_SIGNUP_HOURS and AUDRE_SIGNUP_GB are what a new account gets without a plan. Nothing, unless you set them.
A worker empties AUDRE_WORK_DIR of its own files when it starts. Never share one between workers.`
const env = process.env, [command, ...args] = process.argv.slice(2)
const need = (name: string) => { const v = env[name]; if (!v) throw new Error(`Set ${name}.`); return v }
const option = (name: string, or: number) => { const at = args.indexOf(`--${name}`), n = at < 0 ? or : Number(args.splice(at, 2)[1]); if (!(n >= 0)) throw new Error(`--${name} needs a number.`); return n }

async function main(): Promise<void> {
  if (!command || command === 'help') { console.log(HELP); return }
  const db = new Database(need('AUDRE_DATABASE_URL')), accounts = new Accounts(db, env.AUDRE_SECRET ? new Seal(env.AUDRE_SECRET) : undefined)
  const finish = async () => { await db.close() }
  try {
    await db.migrate()
    const origin = () => new URL(need('AUDRE_ORIGIN')).origin
    switch (command) {
      case 'migrate': console.log('The database is ready.'); return await finish()
      case 'invite': { const hours = option('hours', 5), gb = option('gb', 2); console.log(`${origin()}/#/join/${await accounts.invite(args[0] ?? null, hours, gb)}`); return await finish() }
      case 'reset': console.log(`${origin()}/#/reset/${await accounts.resetLink(args[0] ?? '')}`); return await finish()
      case 'disable': case 'enable': await accounts.disable(args[0] ?? '', command === 'disable'); console.log('Done.'); return await finish()
      case 'two-step-off': await accounts.clearTwoStep(args[0] ?? ''); console.log('Done. A password is enough again.'); return await finish()
      case 'stats': {
        const jobs = new Jobs(db), people = (await db.pool.query("SELECT count(*)::int AS accounts, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.account_id = a.id AND s.used_at > now() - interval '7 days'))::int AS \"signedInThisWeek\" FROM accounts a")).rows[0]
        const speech = await db.system(async q => (await q.query("SELECT coalesce(sum(ms), 0)::float / 3600000 AS hours, coalesce(sum(characters), 0)::int AS characters FROM ledger WHERE month = $1 AND state = 'used'", [month()])).rows[0]), failed = await db.system(async q => (await q.query("SELECT kind, count(*)::int AS failed FROM jobs WHERE status = 'failed' GROUP BY kind")).rows)
        console.log(JSON.stringify({ ...people, speechThisMonth: speech, waiting: await jobs.waiting(), failed, filesToDelete: (await db.pool.query('SELECT count(*)::int AS n FROM deletions WHERE created_at <= now()')).rows[0].n }, null, 2)); return await finish()
      }
      case 'web': case 'worker': break
      default: throw new Error(`Unknown command "${command}".`)
    }
    const objects = env.AUDRE_S3_ENDPOINT ? new S3Store({ endpoint: env.AUDRE_S3_ENDPOINT, bucket: need('AUDRE_S3_BUCKET'), region: env.AUDRE_S3_REGION ?? 'auto', accessKeyId: need('AUDRE_S3_KEY'), secretAccessKey: need('AUDRE_S3_SECRET') }) : new FileStore(resolve(need('AUDRE_FILES_DIR')))
    const store = new Store(db, objects), jobs = new Jobs(db), ledger = new Ledger(db), allowances = new Allowances(db, env.AUDRE_BILLING_URL ? { url: env.AUDRE_BILLING_URL, token: need('AUDRE_BILLING_TOKEN') } : undefined)
    const models = new ModelStore(resolve(env.AUDRE_MODEL_DIR ?? join(env.AUDRE_FILES_DIR ?? '.', 'model'))), engine = new KokoroProvider(models)
    let stop: () => Promise<void>
    if (command === 'worker') {
      if (!(await engine.health()).ready) { console.log('Downloading the voice…'); await models.install('standard') }
      if (!findFfmpeg()) throw new Error('Install FFmpeg. Audiobooks need it.')
      if (env.AUDRE_WORK_DIR) { const dir = resolve(env.AUDRE_WORK_DIR); for (const left of readdirSync(dir)) if (left.startsWith('audre-')) rmSync(join(dir, left), { recursive: true, force: true }); env.TMPDIR = dir }
      const worker = new Worker({ store, jobs, ledger, engine, limits: allowances.of }); worker.start(); console.log('Audre worker is ready.')
      stop = async () => { await worker.close(); await engine.unload() }
    } else {
      const address = origin(); if (!address.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(address)) throw new Error('AUDRE_ORIGIN must start with https://, because people send their passwords to it.')
      const mail = env.AUDRE_SMTP_URL ? smtp(env.AUDRE_SMTP_URL, need('AUDRE_MAIL_FROM')) : undefined, legal = env.AUDRE_TERMS_VERSION ? { terms: need('AUDRE_TERMS_URL'), privacy: need('AUDRE_PRIVACY_URL'), version: env.AUDRE_TERMS_VERSION } : undefined
      const amount = (name: string) => { const n = Number(env[name] || 0); if (!(n >= 0)) throw new Error(`${name} needs a number.`); return n }
      const app = createCloud({ mail, legal, billing: allowances, signUp: env.AUDRE_SIGNUP === '1' ? { hours: amount('AUDRE_SIGNUP_HOURS'), storageGigabytes: amount('AUDRE_SIGNUP_GB') } : undefined, accounts, store, jobs, ledger, limits: a => allowances.of(a.id), paying: allowances.paying, engine: engine.engineVersion(), origin: address, version: VERSION, source: SOURCE_URL, trustProxy: env.AUDRE_TRUST_PROXY === '1', webDir: resolve(env.AUDRE_WEB_DIR ?? join(import.meta.dirname, '../../web/dist')) })
      const server = serve({ fetch: app.fetch, hostname: env.AUDRE_HOST ?? '127.0.0.1', port: Number(env.AUDRE_PORT ?? 4748) }, i => console.log(`Audre is ready on port ${i.port}`))
      const tell = mail && allowances.sells ? setInterval(() => void allowances.deliver(mail, address).catch((e: Error) => console.error(`[audre] payment messages wait: ${e.name}`)), Number(env.AUDRE_NOTICE_SECONDS || 60) * 1000) : undefined
      stop = async () => { clearInterval(tell); server.close(); if ('closeIdleConnections' in server) server.closeIdleConnections(); await new Promise(r => setTimeout(r, 1000)); if ('closeAllConnections' in server) server.closeAllConnections() }
    }
    let stopping = false
    const quit = () => { if (stopping) process.exit(1); stopping = true; void stop().then(() => jobs.close()).then(finish).then(() => process.exit(0), () => process.exit(1)) }
    process.on('SIGINT', quit); process.on('SIGTERM', quit)
  } catch (e) { await finish().catch(() => {}); throw e }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 })
