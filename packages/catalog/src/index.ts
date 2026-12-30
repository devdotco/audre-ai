// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildDocument } from '@audre/document-format'
import { parseEpub } from '../../ingest/src/epub.ts'
import { death, repository } from './find.ts'
import { coverAllowed, refusals, type BookRecord, type Person } from './record.ts'
import { fingerprint, pictures, readEdition, toEpub, type Contributor, type Edition } from './standard-ebooks.ts'
export * from './record.ts'
export * from './standard-ebooks.ts'
export { death, latestDeath, repository } from './find.ts'

export const BOOKS = join(import.meta.dirname, '../books')
/** Measured with our voice, see docs/COST-MODEL.md. */
const CHARACTERS_AN_HOUR = 55_500
const today = () => new Date().toISOString().slice(0, 10)

export function records(dir = BOOKS): BookRecord[] { return readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')) as BookRecord) }
export function save(r: BookRecord, dir = BOOKS): void { if (!/^[a-z0-9-]+$/.test(r.id)) throw new Error('That is not a usable name.'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${r.id}.json`), JSON.stringify(r, null, 2) + '\n') }

export interface Sources { repository: typeof repository; death: typeof death }
/** Fills in a record and says what stands in the way. Approves nothing. */
export async function importBook(name: string, { on = today(), sources = { repository, death } }: { on?: string; sources?: Sources } = {}): Promise<{ record: BookRecord; edition: Edition; problems: string[] }> {
  const { commit, archive } = await sources.repository(name), edition = readEdition(archive), year = Number(on.slice(0, 4))
  const know = async (c: Contributor): Promise<Person> => ({ name: c.name, roles: c.roles, ...await sources.death(c.link) })
  const people: Person[] = []; for (const c of edition.people) people.push(await know(c))
  const cover = edition.artist && edition.files.has('images/cover.jpg') ? await know(edition.artist) : null, notes = [...edition.notes], drawn = pictures(edition)
  if (drawn.length && !people.some(p => p.roles.includes('illustrator'))) notes.push(`It has ${drawn.length} pictures and names no illustrator. Look at them.`)
  if (!coverAllowed({ cover }, year)) notes.push(cover ? `Without its cover: ${cover.name} ${cover.died === null ? 'has no known year of death' : `died in ${cover.died}`}.` : 'It has no cover we can use.')
  const doc = buildDocument(parseEpub(toEpub(edition, { cover: false })))
  const [writer = '', work = ''] = name.split('_'), record: BookRecord = {
    id: `${writer}-${work}`, title: edition.title, author: people.filter(p => p.roles.includes('author')).map(p => p.name).join(' and '), language: edition.language,
    source: { publisher: 'Standard Ebooks', page: edition.page, repository: `https://github.com/standardebooks/${name}`, commit, license: 'CC0-1.0', contents: fingerprint(edition) },
    published: { first: edition.first, years: edition.years }, people, cover, summary: edition.summary, genres: edition.genres, words: edition.words, hours: Math.round(doc.characterCount / CHARACTERS_AN_HOUR * 10) / 10, chapters: doc.sections.length,
    notes, imported: on, approved: null, removed: null,
  }
  return { record, edition, problems: refusals(record, year) }
}
export * from './opds.ts'
