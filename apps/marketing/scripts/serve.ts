// SPDX-License-Identifier: AGPL-3.0-only
// Serves the built site for tests and a local look, with the same addresses and content policy as nginx.conf. Usage: node apps/marketing/scripts/serve.ts [port]
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '../out'), port = Number(process.argv[2] ?? 4750)
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8' }
const csp = /set \$csp "(.*?)"/.exec(readFileSync(join(import.meta.dirname, '../nginx.conf'), 'utf8'))![1]!
createServer((req, res) => {
  res.setHeader('Content-Security-Policy', csp)
  const path = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname), base = join(root, path)
  const file = [path === '/' ? join(root, 'index.html') : base, `${base}.html`].find(f => f.startsWith(root + sep) && existsSync(f) && statSync(f).isFile())
  const data = readFileSync(file ?? join(root, '404.html')), range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''), type = TYPES[extname(file ?? '.html')] ?? 'application/octet-stream'
  if (file && range) { const start = +range[1]!, end = range[2] ? Math.min(+range[2], data.length - 1) : data.length - 1; res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${data.length}`, 'content-length': end - start + 1 }).end(data.subarray(start, end + 1)); return }
  res.writeHead(file ? 200 : 404, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': data.length }).end(data)
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`))
