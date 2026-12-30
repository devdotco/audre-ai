// SPDX-License-Identifier: AGPL-3.0-only
/** The free library as an OPDS 1.2 catalog, which Audre and other reading apps can follow. */
export interface Listed { id: string; title: string; author: string; summary: string; language: string; genres: string[]; /** Year of first publication. */ year: number; /** The day it was approved. */ added: string; bytes: number; cover: boolean }
export const OPDS_TYPE = 'application/atom+xml;profile=opds-catalog;kind=acquisition'
const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!), at = (day: string) => `${day}T00:00:00Z`

/** `site` is the address books and pages are under, without a slash at the end. */
export function opds(books: Listed[], site: string): string {
  const self = `${site}/books/opds.xml`, entry = (b: Listed) => `<entry><title>${x(b.title)}</title><id>${site}/books/${b.id}</id><updated>${at(b.added)}</updated><author><name>${x(b.author)}</name></author><dc:language>${x(b.language)}</dc:language>${b.year < 1450 ? '' : `<dc:issued>${b.year}</dc:issued>`}${b.genres.map(g => `<category term="${x(g)}" label="${x(g)}"/>`).join('')}<summary>${x(b.summary)}</summary><rights>Public domain in the United States. Check the rules where you live.</rights>`
    + `<link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" length="${b.bytes}" href="${site}/library/${b.id}.epub"/><link rel="alternate" type="text/html" href="${site}/books/${b.id}"/>${b.cover ? ['image', 'image/thumbnail'].map(rel => `<link rel="http://opds-spec.org/${rel}" type="image/jpeg" href="${site}/library/${b.id}.jpg"/>`).join('') : ''}</entry>`
  return `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/" xml:lang="en"><id>${self}</id><title>Free books from Audre</title><updated>${at(books.map(b => b.added).sort().at(-1) ?? '1970-01-01')}</updated><author><name>Audre</name><uri>${site}</uri></author><link rel="self" type="${OPDS_TYPE}" href="${self}"/><link rel="start" type="${OPDS_TYPE}" href="${self}"/><link rel="alternate" type="text/html" href="${site}/books"/>\n${books.map(entry).join('\n')}\n</feed>\n`
}
