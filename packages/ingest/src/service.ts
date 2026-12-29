// SPDX-License-Identifier: AGPL-3.0-only
/** Opens files for the rest of a server, at a socket. Run it in a container without a network, a database, keys or anyone's files. */
import { rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { failure, inProcess, type Job, type Reply } from './run.ts'
import { frames, pack } from './wire.ts'

export function serveReader(path: string, { most = 6 } = {}): Promise<Server> {
  let open = 0; rmSync(path, { force: true })
  const server = createServer(line => {
    const gone = new AbortController(), tell = (r: Reply) => { if (line.writable) for (const part of pack(r)) line.write(part) }; let asked = false
    line.on('error', () => {}); line.once('close', () => gone.abort(new Error('gone')))
    line.on('data', frames(value => {
      if (asked) { line.destroy(); return } asked = true
      const { input, gives, timeoutMs, megabytes } = value as Job
      if (open >= most) { tell({ failed: 'Too many files are being opened. Try again in a minute.' }); line.end(); return }
      open++
      void inProcess(input, gives, { signal: gone.signal, ...(timeoutMs ? { timeoutMs } : {}), ...(megabytes ? { megabytes } : {}), onPage: (done, total) => tell({ done, total }) })
        .then(answer => ({ answer }), failure).then(r => { open--; tell(r); line.end() })
    }, () => line.destroy()))
  })
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, () => resolve(server)) })
}
