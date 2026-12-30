// SPDX-License-Identifier: AGPL-3.0-only
/** Reads the public repository of a Standard Ebooks book. Their site keeps bulk downloads for members, so only GitHub is asked. */
import { createHash } from 'node:crypto'
import { unzipSync, zipSync } from 'fflate'
import { all, parseXml, type Xml } from '../../ingest/src/xml.ts'

/** Library of Congress codes for work on the edition, which Standard Ebooks and its volunteers give away under CC0. Any other code counts as part of the book. */
const EDITION = new Set(['bkd', 'bkp', 'blw', 'cov', 'mdc', 'mrk', 'pbl', 'pfr', 'trc', 'tyd', 'tyg', 'wat', 'cph'])
const ROLES: Record<string, string> = { aut: 'author', trl: 'translator', ill: 'illustrator', aui: 'introduction', win: 'introduction', wpr: 'preface', wfw: 'foreword', waw: 'afterword', aft: 'afterword', ann: 'notes', dto: 'dedication', edt: 'editor', com: 'compiler', ctb: 'contributor', art: 'cover artist', cmp: 'composer', lyr: 'lyrics' }
/** Pages about the edition. They stay in the file, but a reader that follows the order given does not start with them. */
const ABOUT = /\/(titlepage|halftitlepage|imprint|colophon|uncopyright)\.xhtml$/
const LICENSE = /dedicate their contributions to the worldwide public domain via the terms in the \[CC0 1\.0 Universal/

export interface Contributor { name: string; roles: string[]; link: string | null }
export interface Edition { title: string; page: string; language: string; summary: string; genres: string[]; words: number; people: Contributor[]; artist: Contributor | null; first: number; years: number[]; notes: string[]; files: Map<string, Uint8Array> }

const text = (n?: Xml) => n?.text.replace(/\s+/g, ' ').trim() ?? ''
const decode = (b: Uint8Array) => new TextDecoder().decode(b)

/** The years in the first paragraph of the colophon, which says when the book was written, published and translated. Edition years come from the second. */
export function yearsIn(colophon: string): { first: number; years: number[]; notes: string[] } {
  const ps = all(parseXml(colophon), 'p'), times = (p?: Xml) => p ? all(p, 'time').map(t => Number(/^-?\d{1,4}/.exec(t.attrs['datetime'] ?? text(t))?.[0])).filter(Number.isFinite) : []
  const years = times(ps[0]), notes: string[] = [], based = /transcription of the (\d{4}) edition/.exec(text(ps[1]))
  if (/\b(circa|about|probably|unknown|posthumous)/i.test(text(ps[0]))) notes.push(`The year is uncertain: “${text(ps[0])}”`)
  if (based) { years.push(Number(based[1])); notes.push(`The text follows the ${based[1]} edition.`) }
  return { first: years.length ? Math.min(...years) : NaN, years: [...new Set(years)].sort((a, b) => a - b), notes }
}

export function readEdition(archive: Uint8Array): Edition {
  let size = 0
  const all_ = unzipSync(archive, { filter: f => { size += f.originalSize; if (size > 600e6) throw new Error('This repository is too large.'); return /^[^/]+\/(src\/|LICENSE\.md$|images\/cover\.jpg$)/.test(f.name) && !f.name.endsWith('/') } })
  const at = new Map(Object.entries(all_).map(([k, v]) => [k.slice(k.indexOf('/') + 1), v])), need = (path: string) => { const f = at.get(path); if (!f) throw new Error(`${path} is missing.`); return f }
  if (!LICENSE.test(decode(need('LICENSE.md')))) throw new Error('The license is not the one we know. Read it first.')
  const opf = all(parseXml(decode(need('src/epub/content.opf'))), 'metadata')[0]!, kids = opf.children, about = (id: string, property: string) => kids.filter(m => m.name === 'meta' && m.attrs['refines'] === `#${id}` && m.attrs['property'] === property).map(text)
  const property = (p: string) => kids.filter(m => m.name === 'meta' && m.attrs['property'] === p && !m.attrs['refines']).map(text)
  const people: Contributor[] = []; let artist: Contributor | null = null
  for (const c of kids.filter(k => k.name === 'creator' || k.name === 'contributor')) {
    const id = c.attrs['id'] ?? '', codes = about(id, 'role'), own = codes.filter(r => !EDITION.has(r)); if (codes.length && !own.length) continue
    const links = kids.filter(l => l.name === 'link' && l.attrs['refines'] === `#${id}`).map(l => l.attrs['href'] ?? ''), who = { name: text(c), roles: [...new Set(own.length ? own.map(r => ROLES[r] ?? `unknown role ${r}`) : ['unknown role'])], link: links.find(h => /^https:\/\/en\.wikipedia\.org\/wiki\//.test(h)) ?? null }
    // Someone can be both, as when an illustrator's picture is on the cover.
    if (who.roles.includes('cover artist')) artist = { ...who, roles: ['cover artist'] }
    const inside = who.roles.filter(r => r !== 'cover artist'); if (inside.length) people.push({ ...who, roles: inside })
  }
  const colophon = yearsIn(decode(need('src/epub/text/colophon.xhtml')))
  return { title: text(kids.find(k => k.name === 'title')), page: text(kids.find(k => k.name === 'identifier')), language: text(kids.find(k => k.name === 'language')) || 'en', summary: property('schema:abstract')[0] ?? '', genres: property('schema:genre'), words: Number(property('schema:wordCount')[0]) || 0, people, artist, ...colophon, files: at }
}

/** Whether every picture beside the cover was drawn by someone on the list cannot be told from the file, so a person looks. */
export const pictures = (e: Edition): string[] => [...e.files.keys()].filter(f => /^src\/epub\/images\//.test(f) && !/\/(cover|logo|titlepage)\.svg$/.test(f))
export function fingerprint(e: Edition): string { const h = createHash('sha256'); for (const [name, data] of [...e.files].sort(([a], [b]) => a < b ? -1 : 1)) h.update(`${name}\0${data.length}\0`).update(data); return h.digest('hex') }

/** The finished book. Same input, same bytes. Without `cover`, the painting is not in the file either. */
export function toEpub(e: Edition, { cover }: { cover: boolean }): Uint8Array {
  const out: Record<string, [Uint8Array, { level: 0 | 9; mtime: Date }]> = {}, mtime = new Date(1980, 0, 1, 12), put = (name: string, data: Uint8Array, level: 0 | 9 = 9) => { out[name] = [data, { level, mtime }] }
  put('mimetype', new TextEncoder().encode('application/epub+zip'), 0)
  for (const [path, data] of [...e.files].sort(([a], [b]) => a < b ? -1 : 1)) {
    const name = path.slice(4); if (!path.startsWith('src/') || name === 'mimetype') continue
    if (!cover && /^epub\/images\/cover\./.test(name)) continue
    if (name !== 'epub/content.opf') { put(name, data); continue }
    let opf = decode(data)
    const manifest = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map(([tag]) => [/\bid="([^"]*)"/.exec(tag)?.[1], /\bhref="([^"]*)"/.exec(tag)?.[1] ?? '']))
    opf = opf.replace(/<itemref\b[^>]*>/g, tag => ABOUT.test(`/${manifest.get(/\bidref="([^"]*)"/.exec(tag)?.[1])}`) && !/\blinear=/.test(tag) ? tag.replace('<itemref', '<itemref linear="no"') : tag)
    if (!cover) opf = opf.replace(/\s*<item\b[^>]*href="images\/cover\.[^>]*>/g, '')
    put(name, new TextEncoder().encode(opf))
  }
  return zipSync(out)
}
