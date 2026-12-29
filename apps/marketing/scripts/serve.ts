// SPDX-License-Identifier: AGPL-3.0-only
// Runs the built site as the container does, for tests and a local look. Usage: node apps/marketing/scripts/serve.ts [port]
import { cpSync, existsSync, readdirSync, utimesSync } from 'node:fs'
import { join, resolve } from 'node:path'

const site = resolve(import.meta.dirname, '..'), run = join(site, '.next/standalone/apps/marketing')
if (!existsSync(run)) throw new Error('Run "pnpm build:site" first.')
cpSync(join(site, 'public'), join(run, 'public'), { recursive: true }); cpSync(join(site, '.next/static'), join(run, '.next/static'), { recursive: true })
if (process.env.AUDRE_PAYLOAD_URL) {
  // Tests bring their own content system. Pages about articles and prices count as old, so the first visit makes them again.
  const pages = join(run, '.next/server/app'), old = Date.now() / 1000 - 3600
  for (const f of readdirSync(pages, { recursive: true, encoding: 'utf8' })) if (/^(blog|sitemap|pricing)/.test(f)) utimesSync(join(pages, f), old, old)
}
process.env.PORT = process.argv[2] ?? '4750'; process.env.HOSTNAME = '127.0.0.1'
await import(join(run, 'server.js'))
