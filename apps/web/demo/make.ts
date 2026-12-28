// SPDX-License-Identifier: AGPL-3.0-only
// Makes the pages and audio for the reader on the website, by running the real Audre over three short passages.
// Usage: node apps/web/demo/make.ts <model folder>
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { createApp } from '../../server/src/index.ts'

// Public domain, from Project Gutenberg's texts.
const BOOKS = [
  { file: 'frankenstein', title: 'Frankenstein', author: 'Mary Wollstonecraft Shelley' },
  { file: 'alice', title: 'Alice’s Adventures in Wonderland', author: 'Lewis Carroll' },
  { file: 'time-machine', title: 'The Time Machine', author: 'H. G. Wells' },
]
const VOICES = ['audre', 'af_heart', 'am_michael', 'bf_emma'], here = import.meta.dirname, out = join(here, 'files/audio')
const dataDir = mkdtempSync(join(tmpdir(), 'audre-demo-')), { app, close } = createApp({ dataDir, modelDir: process.argv[2]! })
const call = async (path: string, method = 'GET', body?: string | Uint8Array<ArrayBuffer>) => {
  const r = await app.request(`http://localhost:4747/api/v1${path}`, { method, headers: { host: 'localhost:4747', ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body } : {}) })
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`)
  return r
}
const mp3 = (wav: ArrayBuffer, file: string) => {
  writeFileSync(join(dataDir, 'in.wav'), Buffer.from(wav))
  const r = spawnSync(ffmpeg as unknown as string, ['-loglevel', 'error', '-y', '-i', join(dataDir, 'in.wav'), '-map_metadata', '-1', '-b:a', '40k', join(out, file)], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 })
  if (r.status !== 0) throw new Error(`${file}: ${r.error ?? String(r.stderr)}`)
}
try {
  mkdirSync(out, { recursive: true })
  const books = [], silent: string[] = []
  for (const b of BOOKS) {
    const { document } = await (await call(`/documents?name=${b.file}.md`, 'POST', new Uint8Array(readFileSync(join(here, 'books', `${b.file}.md`))))).json() as { document: { id: string } }
    await call(`/documents/${document.id}`, 'PATCH', JSON.stringify({ title: b.title, author: b.author }))
    const book = await (await call(`/documents/${document.id}`)).json() as { summary: { id: string; sentenceCount: number }; document: { title: string; author: string } }
    // The library makes a random id. A plain one keeps addresses the same each time this runs.
    book.summary.id = b.file; Object.assign(book.document, { title: b.title, author: b.author }); books.push(book)
    for (const voice of VOICES) for (let n = 0; n < book.summary.sentenceCount; n++) {
      const r = await call(`/documents/${document.id}/sentences/${n}/audio?provider=kokoro-local&voice=${voice}`)
      if (r.status === 204) { silent.push(`${b.file}-${n}`); continue }
      mp3(await r.arrayBuffer(), `${voice}-${b.file}-${n}.mp3`)
    }
    console.log(b.title, book.summary.sentenceCount, 'sentences')
  }
  for (const voice of VOICES) mp3(await (await call(`/voices/sample?provider=kokoro-local&voice=${voice}`)).arrayBuffer(), `${voice}-sample.mp3`)
  const groups = await (await call('/voices')).json() as { provider: { id: string }; voices: { id: string }[] }[], kokoro = groups.find(g => g.provider.id === 'kokoro-local')!
  const settings = await (await call('/settings')).json() as object, status = await (await call('/status')).json() as { version: string }
  writeFileSync(join(here, 'data.json'), JSON.stringify({ version: status.version, settings, voices: { ...kokoro, voices: kokoro.voices.filter(v => VOICES.includes(v.id)) }, books, silent: [...new Set(silent)] }))
} finally { await close(); rmSync(dataDir, { recursive: true, force: true }) }
