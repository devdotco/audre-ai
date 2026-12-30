// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { createApp, dataDirectory, isLoopback } from './index.ts'

const env = process.env
const host = env.AUDRE_HOST ?? '127.0.0.1', port = Number(env.AUDRE_PORT ?? 4747), password = env.AUDRE_PASSWORD || undefined
if (!isLoopback(host) && (!password || password.length < 12)) {
  console.error('Audre will not open your library to the network without a password.\nSet AUDRE_PASSWORD (12 characters or more), or remove AUDRE_HOST to use it on this computer only.')
  process.exit(1)
}
const webDir = resolve(env.AUDRE_WEB_DIR ?? join(import.meta.dirname, '../../web/dist'))
const options = { dataDir: dataDirectory(), ...(env.AUDRE_MODEL_DIR ? { modelDir: resolve(env.AUDRE_MODEL_DIR) } : {}), webDir: existsSync(webDir) ? webDir : undefined, password, allowedHosts: env.AUDRE_ALLOWED_HOSTS?.split(',').map(h => h.trim().toLowerCase()).filter(Boolean) ?? [] }
const { app, close } = (() => { try { return createApp(options) } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1) } })()
const server = serve({ fetch: app.fetch, hostname: host, port }, info => console.log(`Audre is ready at http://${isLoopback(host) ? 'localhost' : host}:${info.port}`))
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Audre may be running already: open http://localhost:${port} to see. To start another copy, set AUDRE_PORT to a different number.` : e.code === 'EACCES' ? `This computer does not allow port ${port}. Set AUDRE_PORT to a number above 1024.` : e.message)
  process.exit(1)
})
let stopping = false
const stop = () => { if (stopping) process.exit(1); stopping = true; server.close(); if ('closeAllConnections' in server) server.closeAllConnections(); void close().then(() => process.exit(0)) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
