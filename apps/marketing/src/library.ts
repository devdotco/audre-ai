// SPDX-License-Identifier: AGPL-3.0-only
/** The free library, as scripts/library.ts prepared it. An empty list means it is off. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Chapter } from '../../../packages/catalog/src/chapters.ts'
import type { Person } from '../../../packages/catalog/src/record.ts'

export interface Shelf { id: string; title: string; author: string; year: number; /** The last year named, which for an old text is its translation's. */ latest: number; /** The day it was approved. */ added: string; hours: number; words: number; summary: string; genres: string[]; language: string; people: Person[]; cover: { by: string } | null; page: string; repository: string; commit: string; /** Size of the download. */ bytes: number; /** Where the story begins. */ start: string; chapters: { slug: string; title: string; part?: string }[] }
const at = (name: string) => join(process.cwd(), '.library', name)
let all: Shelf[] | undefined
export const shelf = (): Shelf[] => all ??= existsSync(at('books.json')) ? JSON.parse(readFileSync(at('books.json'), 'utf8')) as Shelf[] : []
const texts = new Map<string, Chapter[]>()
export function text(id: string): Chapter[] { let t = texts.get(id); if (!t) texts.set(id, t = JSON.parse(readFileSync(at(`${id}.json`), 'utf8')) as Chapter[]); return t }
/** Ancient books were written, not published, and nobody knows the exact year. */
export const ancient = (b: Shelf) => b.year < 1450
export const dated = (b: Shelf) => ancient(b) ? `written around ${b.year}` : String(b.year)
export const length = (hours: number) => hours < 1 ? `${Math.round(hours * 60)} minutes` : `${Math.round(hours * 2) / 2} hours`
/** Fits a page title into what search results show. */
export function titled(start: string, rest: string): string { const all_ = `${start}, ${rest} | Audre`; if (all_.length < 75) return all_; const room = 72 - rest.length; return room > 12 ? `${start.length > room ? `${start.slice(0, room - 1).trimEnd()}…` : start}, ${rest}` : `${start}, ${rest}`.slice(0, 73) + '…' }
