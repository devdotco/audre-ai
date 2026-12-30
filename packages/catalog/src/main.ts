// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOOKS, importBook, offered, records, refusals, save, type BookRecord } from './index.ts'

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
  else if (command === 'remove' && names.length === 1 && option('why')) { const r = find(names[0]!); save({ ...r, approved: null, removed: { on, why: option('why')! } }); console.log(`Removed ${r.title}. Publish the site to take it down.`) }
  else if (command === 'list') for (const r of records()) console.log(`${r.removed ? 'removed ' : offered(r, year) ? 'offered ' : refusals(r, year).length ? 'REFUSED ' : 'waiting '} ${r.id}  ${r.title}, ${r.author}`)
  else { console.log('add <repository …>            look a book up and record its rights\napprove <id …> --by <name>    say yes to it, as a person\nremove <id> --why <reason>    take it down, and keep it down\nlist'); if (command) process.exitCode = 1 }
} catch (e) { console.error((e as Error).message); process.exitCode = 1 }
