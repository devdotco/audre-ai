// SPDX-License-Identifier: AGPL-3.0-only
/** The rights record of one book: what it is, where it came from, and why we may offer it. Plan and rules: docs/LIBRARY-PLAN.md. */
export interface Person { name: string; /** What they did, such as author or translator. */ roles: string[]; /** Null when nobody could say, which keeps the book out. */ died: number | null; /** Where the year was read. */ source: string | null }
export interface BookRecord {
  id: string; title: string; author: string; language: string
  source: { publisher: 'Standard Ebooks'; page: string; repository: string; /** The exact version. */ commit: string; license: 'CC0-1.0'; /** SHA-256 over every file we use. */ contents: string }
  /** First publication, and every year named beside it, such as that of a translation. */
  published: { first: number; years: number[] }
  /** Everyone who added words or pictures to the book itself. */
  people: Person[]
  /** The painter of the cover. When they do not pass, the book goes in without its cover. */
  cover: Person | null
  /** Written by Standard Ebooks and given away under CC0. */
  summary: string; genres: string[]; words: number; hours: number; chapters: number
  /** Things a person should look at before saying yes. */
  notes: string[]
  imported: string; approved: { by: string; on: string } | null; removed: { on: string; why: string } | null
}

/** What stands in the way of offering a book in every country, in `year`. An empty list means none of our rules does. */
export function refusals(r: Pick<BookRecord, 'published' | 'people'>, year: number): string[] {
  const out: string[] = [], latest = Math.max(r.published.first, ...r.published.years)
  if (!Number.isFinite(latest)) out.push('The year of first publication is not known.')
  // The 95th year has to be over: a book of 1931 is free from January 1, 2027.
  else if (latest > year - 96) out.push(`Something in it was first published in ${latest}, less than 95 full years ago.`)
  if (!r.people.some(p => p.roles.includes('author'))) out.push('It has no author on record.')
  for (const p of r.people) if (!passes(p, year)) out.push(p.died === null ? `Nobody could say when ${p.name} (${p.roles.join(', ')}) died.` : `${p.name} (${p.roles.join(', ')}) died in ${p.died}, and the 80th year since then has not ended.`)
  return out
}
/** Protection lasts to the end of a calendar year, so someone who died in 1946 passes on January 1, 2027. */
export const passes = (p: Person, year: number): boolean => p.died !== null && p.died < year - 80
export const coverAllowed = (r: Pick<BookRecord, 'cover'>, year: number): boolean => !!r.cover && passes(r.cover, year)
/** What the public may see. Checked again every time, so a mistake in a file cannot publish a book. */
export const offered = (r: BookRecord, year: number): boolean => !!r.approved && !r.removed && !refusals(r, year).length
