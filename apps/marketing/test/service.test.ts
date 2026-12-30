// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test, vi } from 'vitest'

let close = () => {}
afterEach(() => { close(); vi.unstubAllEnvs(); vi.resetModules() })
/** The answers in turn, the last one again and again. */
const cloud = async (...answers: [number, object][]) => {
  let asked = 0; const server = createServer((_, r) => { const [status, said] = answers[Math.min(asked++, answers.length - 1)]!; r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(said)) }).listen(0, '127.0.0.1')
  await new Promise(r => server.once('listening', r)); close = () => { server.closeAllConnections(); server.close() }
  vi.stubEnv('AUDRE_CLOUD_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`); vi.resetModules()
  return { ...await import('../src/service.ts'), asked: () => asked }
}
const waiting = (kind: string, oldestSeconds: number) => ({ ok: true, waiting: [{ kind, queued: 1, oldestSeconds }] })

test('working, slow and silent, with a second try before saying so', async () => {
  const fine = await cloud([200, { ok: true, waiting: [] }]); expect((await fine.service())!.state).toBe('working'); await Promise.all(Array.from({ length: 20 }, () => fine.service())); expect(fine.asked()).toBe(1); close()
  expect((await (await cloud([200, waiting('speech', 500)])).service())!.state).toBe('slow'); close()
  // An audiobook may wait while people listen.
  expect((await (await cloud([200, waiting('export', 500)])).service())!.state).toBe('working'); close()
  const down = await cloud([500, { error: 'x' }]); expect((await down.service())!.state).toBe('silent'); expect(down.asked()).toBe(2); close()
  expect((await (await cloud([502, {}], [200, { ok: true }])).service())!.state).toBe('working')
})
test('a website without a hosted service says nothing about one', async () => { vi.stubEnv('AUDRE_CLOUD_URL', ''); vi.resetModules(); expect((await import('../src/service.ts')).service()).toBeUndefined() })
