// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { bookAddress, firstSentence, FREE_BOOKS, fromLibrary } from '../src/catalog.ts'

test.each(FREE_BOOKS)('$title meets the rules in docs/CATALOG.md', b => {
  const year = Number(b.checked.slice(0, 4))
  expect(b.published).toBeLessThan(year - 96); for (const died of [b.died, ...(b.others ?? []).map(o => o.died)]) expect(died).toBeLessThanOrEqual(year - 80)
  expect(new URL(bookAddress(b)).host).toBe('www.gutenberg.org'); expect(b.start).not.toBe('')
})
test('reading starts at the first chapter, or at the beginning if the book has changed', () => {
  const section = (title: string, ...ids: number[]) => ({ title, blocks: [{ sentences: ids.map(id => ({ id })) }] }), book = [section('License', 0, 1), section('CHAPTER I. Down', 2, 3)]
  expect(firstSentence(book, 'CHAPTER I.')).toBe(2); expect(firstSentence(book, 'Letter 1')).toBe(0); expect(new Set(FREE_BOOKS.map(b => b.gutenberg)).size).toBe(FREE_BOOKS.length)
})
test('only a file of our own library is offered with one button', () => {
  for (const yes of ['https://tlk.ai/books/library/mary-shelley-frankenstein.epub', 'https://audre.ai/library/mary-shelley-frankenstein.epub']) expect(fromLibrary(yes)).toBe(true)
  for (const no of [undefined, '', 'https://audre.ai/library/../x.epub', 'https://tlk.ai/library/a.epub', 'https://tlk.ai/books/library/../x.epub', 'https://audre.ai.example.com/library/a.epub', 'http://audre.ai/library/a.epub', 'https://audre.ai/library/a.epub?x=1', 'https://example.com/?https://audre.ai/library/a.epub']) expect(fromLibrary(no)).toBe(false)
})
