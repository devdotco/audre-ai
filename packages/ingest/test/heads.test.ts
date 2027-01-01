// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { layoutToSections, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 10): Line => ({ text, x, right: x + text.length * size * 0.5, y, size })
const WORDS = 'harbor lantern winter meadow copper ladder orchard signal kettle river saddle timber velvet window barrel candle'.split(' ')
const text = (page: number, top = 640) => Array.from({ length: 18 }, (_, i) => line(`The ${WORDS[(page * 5 + i) % 16]} and the ${WORDS[(page * 3 + i * 7) % 16]} stood near ${WORDS[(page + i * 3) % 16]} all that day.`, 100, top - i * 13))
/** Sections of one page each: no title is printed three times. */
const TITLES = ['Small boats', 'The long pier', 'Night fishing', 'Nets and knots', 'Selling the catch', 'Storms', 'The ice house', 'Going home']
const book = (head: (i: number, y: number) => Line[], title = (i: number) => [line(`1.${i + 1} ${TITLES[i]}`, 100, 380, 14)]) => layoutToSections(TITLES.map((_, i) => ({ number: i + 9, width: 612, height: 792, lines: [...head(i, 672), ...text(i), ...title(i), ...text(i + 8, 350).slice(0, 8)] })), [], 'T')
const all = (r: ReturnType<typeof book>) => r.sections.flatMap(s => s.blocks).map(b => b.text)

describe('a header that changes with every section', () => {
  test('the title beside the number of the page is left out, and the title in the text stays', () => {
    for (const head of [(i: number, y: number) => [line(`1.${i + 1}. ${TITLES[i]}`, 100, y), line(String(i + 3), 490, y)], (i: number, y: number) => [line(`${i + 3} ${TITLES[i]!.toUpperCase()}`, 100, y)]]) {
      const got = book(head)
      for (const [i, t] of TITLES.entries()) expect(all(got).filter(b => b.toLowerCase().includes(t.toLowerCase())), t).toEqual([`1.${i + 1} ${t}`])
      expect(all(got).join(' ')).not.toMatch(/ day\. \d+ /); expect(got.warnings.join()).toMatch(/Skipped \d+ page numbers and repeated headers/)
    }
  })
  test('without a number it has to be the title of a part of the book', () => {
    expect(all(book((i, y) => [line(TITLES[i]!, 100, y)])).filter(b => b === TITLES[0])).toEqual([])
    const own = ['Salt', 'A new rope', 'Eleven gulls', 'Paint', 'Who was there', 'Tin cups', 'Rain at noon', 'Letters'], got = all(book((i, y) => [line(own[i]!, 100, y)]))
    for (const t of own) expect(got.join(' ')).toContain(t)
  })
  test('roman numbers of the first pages count too', () => {
    const numbers = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii'], got = all(book((i, y) => [line(TITLES[i]!, 100, y), line(numbers[i]!, 490, y)]))
    expect(got.filter(b => /^(Storms|Small boats)/.test(b))).toEqual([])
  })
})

test('a title on two lines is known by both of them', () => {
  const got = all(book((i, y) => [line(`${i + 3} ${TITLES[i]} of the old town`, 100, y)], i => [line(TITLES[i]!, 100, 385, 14), line('of the old town', 100, 369, 14)]))
  expect(got.filter(b => b.includes('old town'))).toEqual(TITLES.map(t => `${t} of the old town`))
})

describe('what only looks like a header', () => {
  test('a recipe on each page, numbered like the pages, keeps its title', () => {
    const got = all(book((i, y) => [line(`${i + 3} ${TITLES[i]}`, 100, y)], () => [])).join(' ')
    for (const t of TITLES) expect(got).toContain(t)
  })
  test('a small heading at the top of each page, named in the outline, is read', () => {
    const pages = TITLES.map((t, i) => ({ number: i + 1, width: 612, height: 792, lines: [line(t, 100, 672), ...text(i)] })), got = layoutToSections(pages, TITLES.map((title, i) => ({ title, page: i + 1 })), 'T').sections.flatMap(s => s.blocks).map(b => b.text).join(' ')
    for (const t of TITLES) expect(got).toContain(t)
  })
  test('numbers that do not follow the pages are not page numbers', () => {
    const got = all(book((i, y) => [line(`${[40, 12, 7, 90, 3, 55, 21, 8][i]} ${WORDS[i]} were counted`, 100, y)])).join(' ')
    for (const w of WORDS.slice(0, 8)) expect(got).toContain(`${w} were counted`)
  })
  test('the first line of a page that goes on in the text is not a header', () => {
    expect(all(book((i) => [line(`${i + 3} ${WORDS[i]} boats went out past the pier before the wind turned and`, 100, 653)])).join(' ')).toContain('3 harbor boats went out')
  })
})
