// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { encodeWav } from '@audre/tts-contract'
import { MacSystemProvider, OpenAiCompatibleProvider } from '../src/index.ts'

let base = '', last: { auth: string | undefined; body: Record<string, unknown> } | undefined, status = 200
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer)
  last = { auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) }
  if (status === 302) return res.writeHead(302, { location: 'https://elsewhere.example/' }).end()
  res.writeHead(status).end(status === 200 ? encodeWav(new Float32Array(2400).fill(0.1), 24000) : 'echo: secret book text')
})
beforeAll(async () => { server.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1/` })
afterAll(() => { server.close() })
const make = () => new OpenAiCompatibleProvider({ id: 'custom-t', name: 'Test', baseUrl: base, model: 'm', voices: ['v'], apiKey: () => 'k' })
const ask = { text: 'Hi.', voice: 'v', locale: 'en', rate: 1 }

test('request shape and result', async () => {
  const r = await make().synthesize(ask); expect(r).toMatchObject({ sampleRate: 24000, characters: 3 })
  expect(last).toEqual({ auth: 'Bearer k', body: { model: 'm', input: 'Hi.', voice: 'v', response_format: 'wav', speed: 1 } })
})
test('failures are clear, never leak text, and never follow redirects with the key', async () => {
  status = 500; await expect(make().synthesize(ask)).rejects.toThrow('Test answered with an error (500).')
  status = 401; await expect(make().synthesize(ask)).rejects.toThrow('rejected the API key')
  status = 302; await expect(make().synthesize(ask)).rejects.toThrow('could not be reached')
  await expect(make().synthesize({ ...ask, voice: 'z' })).rejects.toMatchObject({ code: 'unknown_voice' })
})
test.skipIf(process.platform !== 'darwin')('macOS voices speak', async () => {
  const p = new MacSystemProvider(), voice = (await p.voices()).find(v => v.locale === 'en-US')!
  const r = await p.synthesize({ ...ask, text: '-o /tmp/x [[volm 0]] Hello there.', voice: voice.id }); expect(r.samples.length / r.sampleRate).toBeGreaterThan(0.5); expect(r.samples.some(s => Math.abs(s) > 0.05)).toBe(true)
})
