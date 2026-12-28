// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { bookAddress, firstSentence, FREE_BOOKS } from '../src/catalog.ts'

test.each(FREE_BOOKS)('$title meets the rules in docs/CATALOG.md', b => {
  const year = Number(b.checked.slice(0, 4))
  expect(b.published).toBeLessThan(year - 96); for (const died of [b.died, ...(b.others ?? []).map(o => o.died)]) expect(died).toBeLessThanOrEqual(year - 80)
  expect(new URL(bookAddress(b)).host).toBe('www.gutenberg.org'); expect(b.start).not.toBe('')
})
test('reading starts at the first chapter, or at the beginning if the book has changed', () => {
  const section = (title: string, ...ids: number[]) => ({ title, blocks: [{ sentences: ids.map(id => ({ id })) }] }), book = [section('License', 0, 1), section('CHAPTER I. Down', 2, 3)]
  expect(firstSentence(book, 'CHAPTER I.')).toBe(2); expect(firstSentence(book, 'Letter 1')).toBe(0); expect(new Set(FREE_BOOKS.map(b => b.gutenberg)).size).toBe(FREE_BOOKS.length)
})
