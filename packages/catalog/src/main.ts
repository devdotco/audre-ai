// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOOKS, coverAllowed, importBook, offered, readEdition, records, refusals, repository, save, type BookRecord } from './index.ts'

const COVERS = join(BOOKS, '../covers'), coverOf = (id: string) => join(COVERS, `${id}.jpg`)
/** A small picture for the website, made once and kept beside the record. Needs the FFmpeg that developers have. */
async function makeCover(r: BookRecord): Promise<void> {
  const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string, dir = mkdtempSync(join(tmpdir(), 'cover-')), from = join(dir, 'cover.jpg')
  try { writeFileSync(from, readEdition((await repository(r.source.repository.split('/').at(-1)!, r.source.commit)).archive).files.get('images/cover.jpg')!); execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', from, '-vf', 'scale=400:600:force_original_aspect_ratio=increase,crop=400:600', '-q:v', '5', '-map_metadata', '-1', coverOf(r.id)]) }
  finally { rmSync(dir, { recursive: true }) }
}

const [command, ...rest] = process.argv.slice(2), year = new Date().getFullYear(), on = new Date().toISOString().slice(0, 10)
const option = (name: string) => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1] }, names = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'))
const find = (id: string): BookRecord => { const f = join(BOOKS, `${id}.json`); if (!/^[a-z0-9-]+$/.test(id) || !existsSync(f)) throw new Error(`There is no record of ${id}.`); return JSON.parse(readFileSync(f, 'utf8')) as BookRecord }
try {
  if (command === 'add' && names.length) for (const name of names) {
    try {
      const { record: r, problems } = await importBook(name)
      if (problems.length) { console.log(`REFUSED  ${r.title}\n  ${problems.join('\n  ')}`); continue }
      // A new version has to be looked at again.
      const old = existsSync(join(BOOKS, `${r.id}.json`)) ? find(r.id) : undefined
      if (old?.removed) { console.log(`REFUSED  ${r.title}\n  It was removed on ${old.removed.on}: ${old.removed.why}`); continue }
      save({ ...r, approved: old?.source.contents === r.source.contents ? old.approved : null })
      console.log(`WAITING  ${r.title}, ${r.author}, ${r.published.first}, ${r.hours} h${r.notes.map(n => `\n  ${n}`).join('')}`)
    } catch (e) { console.log(`FAILED   ${name}: ${(e as Error).message}`); process.exitCode = 1 }
  }
  else if (command === 'approve' && names.length && option('by')) for (const id of names) { const r = find(id), problems = refusals(r, year); if (r.removed) problems.push(`It was removed on ${r.removed.on}.`); if (problems.length) throw new Error(`${r.title}: ${problems.join(' ')}`); save({ ...r, approved: { by: option('by')!, on } }); console.log(`Approved ${r.title}.`) }
  else if (command === 'remove' && names.length === 1 && option('why')) { const r = find(names[0]!); save({ ...r, approved: null, removed: { on, why: option('why')! } }); if (existsSync(coverOf(r.id))) rmSync(coverOf(r.id)); console.log(`Removed ${r.title}. Publish the site to take it down.`) }
  else if (command === 'covers') { for (const r of records()) if (coverAllowed(r, year) && !r.removed && !existsSync(coverOf(r.id))) { await makeCover(r); console.log(`Cover made for ${r.title}.`) } }
  else if (command === 'list') for (const r of records()) console.log(`${r.removed ? 'removed ' : offered(r, year) ? 'offered ' : refusals(r, year).length ? 'REFUSED ' : 'waiting '} ${r.id}  ${r.title}, ${r.author}`)
  else { console.log('add <repository …>            look a book up and record its rights\napprove <id …> --by <name>    say yes to it, as a person\nremove <id> --why <reason>    take it down, and keep it down\ncovers                        make the small covers that are missing\nlist'); if (command) process.exitCode = 1 }
} catch (e) { console.error((e as Error).message); process.exitCode = 1 }
