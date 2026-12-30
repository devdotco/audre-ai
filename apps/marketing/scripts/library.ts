// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Prepares the free library before the site is built: chapters to read, a file to download and the covers.
 * Books come from their public repositories, at the exact version a person approved, and stop the build if they differ.
 * Without AUDRE_LIBRARY=1 it leaves an empty list, and the site shows no library.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { coverAllowed, fingerprint, offered, readEdition, records, repository, toEpub, type BookRecord } from '../../../packages/catalog/src/index.ts'
import { chaptersOf } from '../../../packages/catalog/src/chapters.ts'
import type { Shelf } from '../src/library.ts'

const site = join(import.meta.dirname, '..'), files = join(site, 'public/library'), texts = join(site, '.library'), kept = join(site, '../../.data/library')
// Emptied every time, so that a removed book cannot stay behind.
rmSync(files, { recursive: true, force: true }); rmSync(texts, { recursive: true, force: true }); mkdirSync(texts, { recursive: true })

async function archive(r: BookRecord): Promise<Uint8Array> {
  const name = r.source.repository.split('/').at(-1)!, file = join(kept, `${name}-${r.source.commit}.zip`)
  if (existsSync(file)) return readFileSync(file)
  for (let tries = 1; ; tries++) try {
    const got = (await repository(name, r.source.commit)).archive; mkdirSync(kept, { recursive: true }); writeFileSync(`${file}.part`, got); renameSync(`${file}.part`, file); return got
  } catch (e) { if (tries === 4) throw new Error(`${r.title} could not be fetched: ${(e as Error).message}`); await new Promise(go => setTimeout(go, tries * 5000)) }
}
async function prepare(r: BookRecord, year: number): Promise<Shelf> {
  const edition = readEdition(await archive(r)); if (fingerprint(edition) !== r.source.contents) throw new Error(`${r.title} is not what was approved.`)
  const cover = coverAllowed(r, year), file = toEpub(edition, { cover }), { chapters, pictures } = chaptersOf(edition, r.id), art = join(site, '../../packages/catalog/covers', `${r.id}.jpg`)
  mkdirSync(join(files, r.id), { recursive: true }); writeFileSync(join(files, `${r.id}.epub`), file); if (cover) copyFileSync(art, join(files, `${r.id}.jpg`)); for (const [name, data] of pictures) writeFileSync(join(files, r.id, name), data)
  writeFileSync(join(texts, `${r.id}.json`), JSON.stringify(chapters))
  return { id: r.id, title: r.title, author: r.author, year: r.published.first, latest: Math.max(...r.published.years, r.published.first), added: r.approved!.on, hours: r.hours, words: r.words, summary: r.summary, genres: r.genres, language: r.language, people: r.people, cover: cover ? { by: r.cover!.name } : null, page: r.source.page, repository: r.source.repository, commit: r.source.commit, bytes: file.length, start: (chapters.find(c => !c.front) ?? chapters[0]!).slug, chapters: chapters.map(({ slug, title, part }) => ({ slug, title, ...(part ? { part } : {}) })) }
}
const year = new Date().getFullYear(), books = process.env.AUDRE_LIBRARY === '1' ? records().filter(r => offered(r, year)) : [], shelf: Shelf[] = [], queue = [...books]
await Promise.all(Array.from({ length: 4 }, async () => { for (let r = queue.shift(); r; r = queue.shift()) shelf.push(await prepare(r, year)) }))
const key = (t: string) => t.replace(/^(The|A|An) /, '')
writeFileSync(join(texts, 'books.json'), JSON.stringify(shelf.sort((a, b) => key(a.title).localeCompare(key(b.title), 'en'))))
console.log(books.length ? `${shelf.length} books, ${shelf.reduce((n, b) => n + b.chapters.length, 0)} chapters.` : 'The library is off.')
