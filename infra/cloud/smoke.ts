// SPDX-License-Identifier: AGPL-3.0-only
/** Uses a running service the way a person would, with a new account that it deletes again. Run with an invitation link. */
const [link] = process.argv.slice(2); if (!link) throw new Error('Give an invitation link.')
const { origin, hash } = new URL(link), password = crypto.randomUUID(); let cookie = ''
async function call(method: string, path: string, body?: unknown, expected = 200): Promise<Response> {
  const r = await fetch(`${origin}/api/v1${path}`, { method, headers: { cookie, ...(typeof body === 'object' && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}) }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }) })
  if (r.status !== expected) throw new Error(`${method} ${path} answered ${r.status}: ${(await r.text()).slice(0, 300)}`)
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]!
  return r
}
const TEXT = `# The Lamp\n\n${['The lamp was lit and the kettle was on.', 'Outside, the rain had been falling since the middle of the afternoon, and nobody expected it to stop.', 'She turned the page.', 'There was a letter between the leaves, folded twice and never opened.', 'It was addressed to her grandfather in a hand she did not know.'].join(' ')}\n`
await call('GET', '/documents', undefined, 401)
await call('POST', '/account', { invite: hash.split('/').at(-1), email: `check-${Date.now()}@example.com`, password }, 201)
try {
  // The worker may still be downloading the voice.
  const { document: { id, sentenceCount } } = await (await call('POST', '/documents?name=lamp.md', new TextEncoder().encode(TEXT), 201)).json()
  const query = new URLSearchParams({ provider: 'audre-cloud', voice: 'audre' }); let seconds = 0, waited = 0
  for (let n = 0; n < sentenceCount; n++) { const at = performance.now(), wav = await (await call('GET', `/documents/${id}/sentences/${n}/audio?${query}`)).arrayBuffer(), took = (performance.now() - at) / 1000; if (n) { seconds += (wav.byteLength - 44) / 48000; waited += took } else console.log(`First sentence after ${took.toFixed(1)} s, with the model loading`) }
  console.log(`Then ${seconds.toFixed(1)} s of speech in ${waited.toFixed(1)} s, a real-time factor of ${(waited / seconds).toFixed(2)}`)
  const { id: job } = await (await call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'm4b' }, 202)).json()
  for (let i = 0; ; i++) { const [e] = await (await call('GET', '/exports')).json(); if (e.status === 'done') break; if (e.status === 'failed' || i > 60) throw new Error(`The audiobook was not made: ${e.status} ${e.error ?? ''}`); await new Promise(r => setTimeout(r, 1000)) }
  const file = Buffer.from(await (await call('GET', `/exports/${job}/file`)).arrayBuffer()); if (file.subarray(4, 8).toString() !== 'ftyp') throw new Error('The audiobook is not an M4B file.')
  const { usage } = await (await call('GET', '/account')).json(); console.log(`Audiobook of ${file.length} bytes. ${(usage.hours * 3600).toFixed(1)} s counted.`)
} finally { await call('DELETE', '/account', { password }, 204) }
await call('GET', '/documents', undefined, 401)
console.log('The hosted service works.')
