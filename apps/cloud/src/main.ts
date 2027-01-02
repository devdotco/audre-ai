#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, rmSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { readAt, serveReader, shareLookups } from '@audre/ingest'
import { KokoroProvider, ModelStore } from '@audre/kokoro'
import { findFfmpeg } from '@audre/narration'
import { SOURCE_URL, VERSION } from '@audre/server'
import { messages } from './mail.ts'
import { Accounts, Admin, Allowances, createCloud, Database, Figures, FileStore, Hooks, Jobs, leakedPasswords, Ledger, S3Store, Seal, partOf, passSecret, Services, smtp, Store, Worker } from './index.ts'

const HELP = `Audre hosted service

  web                                   serve people (AUDRE_ORIGIN, AUDRE_PORT)
  worker                                open files and make speech
  reader                                open files from strangers for the other two, at AUDRE_READER. Needs no database
  migrate                               prepare the database
  invite [email] --hours 5 --gb 2       make an invitation link
  reset <email>                         make a one-hour password link
  disable <email>    enable <email>     lock or unlock an account, and sign it out
  two-step-off <email>                  for someone who lost their phone and their recovery codes
  admin <email>      admin-off <email>  let someone use the admin page, or stop that
  block <email> <book>                  close one book after a complaint, and tell its owner. The book is its id or address
  unblock <email> <book>                open it again
  blocked                               every blocked book, by account and id
  stats                                 totals only, never names or content
  alert                                 email the admins what is typed or piped in

Needs AUDRE_DATABASE_URL and either AUDRE_FILES_DIR or AUDRE_S3_ENDPOINT, _BUCKET, _REGION, _KEY and _SECRET.
AUDRE_SECRET, 32 characters or more, turns on two-step sign-in. Keep it: without it those accounts cannot sign in.
AUDRE_SMTP_URL and AUDRE_MAIL_FROM let it send email, so people can reset passwords themselves.
AUDRE_SIGNUP=1 lets anyone join. It needs email, and AUDRE_TERMS_URL, AUDRE_PRIVACY_URL and AUDRE_TERMS_VERSION.
AUDRE_THREADS is how many cores a worker uses for speech. All of them, up to four, unless you set it.
AUDRE_SCAN_PAGES is how many scanned pages each account may have read in a month. 600, unless you set it.
AUDRE_READER is the socket where a separate reader opens files. Without it, web and worker open them in a process of their own.
AUDRE_OWN_ADDRESSES are this server's public addresses, separated by commas. Imports and messages never go there.
AUDRE_LEAKED_PASSWORDS=off stops new passwords being compared with the public list at Have I Been Pwned.
AUDRE_SIGNUP_HOURS and AUDRE_SIGNUP_GB are what a new account gets without a plan. Nothing, unless you set them.
A worker empties AUDRE_WORK_DIR of its own files when it starts. Never share one between workers.`
const env = process.env, [command, ...args] = process.argv.slice(2)
const need = (name: string) => { const v = env[name]; if (!v) throw new Error(`Set ${name}.`); return v }
const option = (name: string, or: number) => { const at = args.indexOf(`--${name}`), n = at < 0 ? or : Number(args.splice(at, 2)[1]); if (!(n >= 0)) throw new Error(`--${name} needs a number.`); return n }

async function main(): Promise<void> {
  if (!command || command === 'help') { console.log(HELP); return }
  if (command === 'reader') { const server = await serveReader(need('AUDRE_READER')); console.log('Audre reader is ready.'); for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => { server.close(); process.exit(0) }); return }
  const db = new Database(need('AUDRE_DATABASE_URL')), accounts = new Accounts(db, env.AUDRE_SECRET ? new Seal(env.AUDRE_SECRET) : undefined)
  const finish = async () => { await db.close() }
  try {
    await db.migrate()
    const origin = () => new URL(need('AUDRE_ORIGIN')).origin
    const files = () => env.AUDRE_S3_ENDPOINT ? new S3Store({ endpoint: env.AUDRE_S3_ENDPOINT, bucket: need('AUDRE_S3_BUCKET'), region: env.AUDRE_S3_REGION ?? 'auto', accessKeyId: need('AUDRE_S3_KEY'), secretAccessKey: need('AUDRE_S3_SECRET') }) : new FileStore(resolve(need('AUDRE_FILES_DIR')))
    switch (command) {
      case 'migrate': console.log('The database is ready.'); return await finish()
      case 'invite': { const hours = option('hours', 5), gb = option('gb', 2); console.log(`${origin()}/#/join/${await accounts.invite(args[0] ?? null, hours, gb)}`); return await finish() }
      case 'reset': console.log(`${origin()}/#/reset/${await accounts.resetLink(args[0] ?? '')}`); return await finish()
      case 'disable': case 'enable': await accounts.disable(args[0] ?? '', command === 'disable'); console.log('Done.'); return await finish()
      case 'two-step-off': await accounts.clearTwoStep(args[0] ?? ''); console.log('Done. A password is enough again.'); return await finish()
      case 'admin': case 'admin-off': await accounts.setAdmin(args[0] ?? '', command === 'admin'); console.log(command === 'admin' ? 'Done. They need two-step sign-in, then the page is under Settings.' : 'Done.'); return await finish()
      case 'block': case 'unblock': {
        const on = command === 'block', id = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(args[1] ?? '')?.[0].toLowerCase(), { rows: [a] } = await db.pool.query('SELECT id, email FROM accounts WHERE email = $1', [(args[0] ?? '').trim().toLowerCase()])
        if (!a) throw new Error('No account has that address.'); if (!id) throw new Error('Name the book by its id or its address in Audre.')
        const store = new Store(db, files()); if (!await store.block(a.id, id, on)) throw new Error(on ? 'That account has no such book, or it is blocked already.' : 'That account has no such blocked book.')
        // Blocked already, so a message that fails must not look like a failed block.
        const told = env.AUDRE_SMTP_URL ? await smtp(env.AUDRE_SMTP_URL, need('AUDRE_MAIL_FROM'), partOf(env.AUDRE_PART_OF))({ to: a.email, ...(on ? messages.blocked(origin(), env.AUDRE_TERMS_URL) : messages.unblocked(origin())) }).then(() => true, () => false) : false, n = (await store.blocked(a.id)).length
        console.log(`Done. ${told ? 'Their owner was told by email.' : 'NO EMAIL WAS SENT. Tell the owner yourself.'} Blocked books in this account now: ${n}.`); return await finish()
      }
      case 'blocked': { const store = new Store(db, files()); for (const a of (await db.pool.query('SELECT id, email FROM accounts ORDER BY email')).rows) for (const b of await store.blocked(a.id)) console.log(`${b.at.slice(0, 10)}  ${a.email}  ${b.id}`); return await finish() }
      case 'stats': console.log(JSON.stringify(await new Admin(db, new Jobs(db), accounts, { figures: new Figures(db) }).stats(), null, 2)); return await finish()
      case 'alert': {
        const mail = smtp(need('AUDRE_SMTP_URL'), need('AUDRE_MAIL_FROM'), partOf(env.AUDRE_PART_OF)); let text = ''; for await (const part of process.stdin) text += part; if (!text.trim()) throw new Error('There is nothing to send.')
        const { rows } = await db.pool.query('SELECT email FROM accounts WHERE admin AND NOT disabled'); if (!rows.length) throw new Error('There is no admin to tell.')
        for (const { email } of rows) await mail({ to: email, ...messages.alert(text.trim().slice(0, 2000), origin()) }); console.log(`Told ${rows.length}.`); return await finish()
      }
      case 'web': case 'worker': break
      default: throw new Error(`Unknown command "${command}".`)
    }
    readAt(env.AUDRE_READER || undefined); shareLookups(env.AUDRE_OWN_ADDRESSES?.split(',').map(a => a.trim()).filter(Boolean))
    const objects = files()
    const store = new Store(db, objects), jobs = new Jobs(db), ledger = new Ledger(db), figures = new Figures(db), allowances = new Allowances(db, env.AUDRE_BILLING_URL ? { url: env.AUDRE_BILLING_URL, token: need('AUDRE_BILLING_TOKEN') } : undefined)
    const hooks = env.AUDRE_SECRET ? new Hooks(db, new Seal(env.AUDRE_SECRET)) : undefined, services = env.AUDRE_SECRET ? new Services(db, new Seal(env.AUDRE_SECRET)) : undefined
    const models = new ModelStore(resolve(env.AUDRE_MODEL_DIR ?? join(env.AUDRE_FILES_DIR ?? '.', 'model'))), 
      // The app leaves a core for its reader. A server's worker has nobody in front of it, and on two cores that would halve its speed.
      engine = new KokoroProvider(models, { threads: Number(env.AUDRE_THREADS) || Math.min(4, availableParallelism()) })
    let stop: () => Promise<void>
    if (command === 'worker') {
      if (!(await engine.health()).ready) { console.log('Downloading the voice…'); await models.install('standard') }
      if (!findFfmpeg()) throw new Error('Install FFmpeg. Audiobooks need it.')
      if (env.AUDRE_WORK_DIR) { const dir = resolve(env.AUDRE_WORK_DIR); for (const left of readdirSync(dir)) if (left.startsWith('audre-')) rmSync(join(dir, left), { recursive: true, force: true }); env.TMPDIR = dir }
      const worker = new Worker({ figures, store, jobs, ledger, engine, hooks, services, limits: allowances.of, ...(env.AUDRE_SCAN_PAGES ? { scanPages: Number(env.AUDRE_SCAN_PAGES) } : {}) }); worker.start(); console.log('Audre worker is ready.')
      stop = async () => { await worker.close(); await engine.unload() }
    } else {
      const address = origin(); if (!address.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(address)) throw new Error('AUDRE_ORIGIN must start with https://, because people send their passwords to it.')
      const mail = env.AUDRE_SMTP_URL ? smtp(env.AUDRE_SMTP_URL, need('AUDRE_MAIL_FROM'), partOf(env.AUDRE_PART_OF)) : undefined, legal = env.AUDRE_TERMS_VERSION ? { terms: need('AUDRE_TERMS_URL'), privacy: need('AUDRE_PRIVACY_URL'), version: env.AUDRE_TERMS_VERSION } : undefined
      const amount = (name: string) => { const n = Number(env[name] || 0); if (!(n >= 0)) throw new Error(`${name} needs a number.`); return n }
      const app = createCloud({ partOf: partOf(env.AUDRE_PART_OF), passSecret: passSecret(env.AUDRE_PASS_SECRET), leaked: env.AUDRE_LEAKED_PASSWORDS === 'off' ? undefined : leakedPasswords(), figures, hooks, services, mail, legal, billing: allowances, signUp: env.AUDRE_SIGNUP === '1' ? { hours: amount('AUDRE_SIGNUP_HOURS'), storageGigabytes: amount('AUDRE_SIGNUP_GB') } : undefined, accounts, store, jobs, ledger, limits: a => allowances.of(a.id), paying: allowances.paying, engine: engine.engineVersion(), origin: address, version: VERSION, source: SOURCE_URL, trustProxy: env.AUDRE_TRUST_PROXY === '1', webDir: resolve(env.AUDRE_WEB_DIR ?? join(import.meta.dirname, '../../web/dist')) })
      const server = serve({ fetch: app.fetch, hostname: env.AUDRE_HOST ?? '127.0.0.1', port: Number(env.AUDRE_PORT ?? 4748) }, i => console.log(`Audre is ready on port ${i.port}`))
      const tell = mail && allowances.sells ? setInterval(() => void allowances.deliver(mail, address).catch((e: Error) => console.error(`[audre] payment messages wait: ${e.name}`)), Number(env.AUDRE_NOTICE_SECONDS || 60) * 1000) : undefined
      stop = async () => { clearInterval(tell); server.close(); if ('closeIdleConnections' in server) server.closeIdleConnections(); await new Promise(r => setTimeout(r, 1000)); if ('closeAllConnections' in server) server.closeAllConnections() }
    }
    let stopping = false
    const quit = () => { if (stopping) process.exit(1); stopping = true; void stop().then(() => figures.save()).then(() => jobs.close()).then(finish).then(() => process.exit(0), () => process.exit(1)) }
    process.on('SIGINT', quit); process.on('SIGTERM', quit)
  } catch (e) { await finish().catch(() => {}); throw e }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 })
