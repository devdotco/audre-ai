// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { speechText } from '@audre/document-format'
import { importFile } from '../src/index.ts'
import { htmlToBlocks } from '../src/html.ts'
import { layoutToSections, readingOrder, toLines, type Line } from '../src/pdf.ts'
import { hyphens } from '../src/plain.ts'

const item = (text: string, x: number, y: number, width = text.length * 5, size = 10) => ({ text, x, y, width, size })
const order = (items: ReturnType<typeof item>[]) => readingOrder(toLines(items), 612).map(c => c.map(l => l.text).join(' '))
const rows = (n: number, x: number, width: number, name: string, top = 700) => Array.from({ length: n }, (_, i) => item(`the ${name} text ${i}`, x, top - i * 12, width))
const words = (blocks: { text: string }[]) => blocks.map(b => b.text).join(' ')

describe('columns of a PDF page', () => {
  test('three columns with little space between them are read one after the other', () => {
    const got = order([...rows(12, 40, 170, 'left'), ...rows(12, 219, 170, 'middle'), ...rows(12, 398, 170, 'right')])
    expect(got).toEqual(['left', 'middle', 'right'].map(n => Array.from({ length: 12 }, (_, i) => `the ${n} text ${i}`).join(' ')))
  })
  test('a line across the page divides what is above it from what is below', () => {
    const got = order([...rows(8, 40, 250, 'a'), ...rows(8, 320, 250, 'b'), item('A title across the whole page', 40, 590, 530), ...rows(8, 40, 250, 'c', 570), ...rows(8, 320, 250, 'd', 570)]).join(' ')
    expect(['a text 7', 'b text 0', 'A title', 'c text 0', 'c text 7', 'd text 0'].map(t => got.indexOf(t))).toEqual(['a text 7', 'b text 0', 'A title', 'c text 0', 'c text 7', 'd text 0'].map(t => got.indexOf(t)).sort((a, b) => a - b))
  })
  test('the numbers of a list and the page numbers of a contents page stay with their lines', () => {
    const list = Array.from({ length: 10 }, (_, i) => [item(`[${i + 1}]`, 40, 700 - i * 12, 14), item(`A. Writer, a paper about it, ${1990 + i}`, 60, 700 - i * 12, 400)]).flat()
    expect(toLines(list).map(l => l.text)[4]).toBe('[5] A. Writer, a paper about it, 1994')
    const contents = Array.from({ length: 10 }, (_, i) => [item(`A chapter ${i} . . . . . .`, 40, 700 - i * 12, 480), item(`${i + 11}`, 528, 700 - i * 12, 10)]).flat()
    expect(toLines(contents).map(l => l.text)[4]).toBe('A chapter 4 . . . . . . 15')
  })
  test('text beside a table is not read into it', () => {
    const table = Array.from({ length: 8 }, (_, i) => [item(`Region ${i}`, 40, 697 - i * 17, 60), item(`${40 + i}`, 160, 697 - i * 17, 12), item(`${i}`, 230, 697 - i * 17, 8)]).flat()
    const got = order([...table, ...rows(12, 320, 240, 'story')])
    expect(got).toHaveLength(2); expect(got[1]).toBe(Array.from({ length: 12 }, (_, i) => `the story text ${i}`).join(' '))
  })
  test('the rows of a table are not taken for columns', () => {
    const got = order(Array.from({ length: 10 }, (_, i) => [item(`The name of the thing ${i}`, 40, 700 - i * 14, 130), item(`${i}0`, 330, 700 - i * 14, 12), item(`${i}5`, 430, 700 - i * 14, 12)]).flat())
    expect(got).toHaveLength(1); expect(got[0]).toContain('The name of the thing 3 30 35 The name of the thing 4')
  })
  test('a page of many small pieces does not take long', () => {
    const started = Date.now(), many = Array.from({ length: 20_000 }, (_, i) => item('the', (i * 37) % 600, 780 - (i % 760), i % 3 ? 12 : 140, 8))
    readingOrder(toLines(many), 612); expect(Date.now() - started).toBeLessThan(4000)
  })
})

describe('what is printed again on every page', () => {
  const line = (text: string, x: number, y: number, width = 330): Line => ({ text, x, y, right: x + width, size: 10 })
  const page = (number: number, top: Line[]) => ({ number, width: 612, height: 792, lines: [...top, ...Array.from({ length: 20 }, (_, i) => line(`page ${'abcdefgh'[number]} has the line ${'abcdefghijklmnopqrst'[i]} of the text.`, 140, 620 - i * 12))] })
  test('a header is left out where the page has wide margins', () => {
    const got = words(layoutToSections([1, 2, 3, 4, 5, 6].map(n => page(n, [line(String(n), 140, 660, 6), line('A CASE v. ANOTHER', 200, 660, 160), line('Opinion of the Court', 240, 644, 100)])), [], 'T').sections.flatMap(s => s.blocks))
    expect(got).not.toMatch(/ANOTHER|Opinion/); expect(got).not.toMatch(/(^|\s)\d(\s|$)/); expect(got).toContain('page b has the line a')
  })
  test('the first row of a table is not a header, though several pages begin with one', () => {
    const got = words(layoutToSections([1, 2, 3, 4, 5, 6].map(n => page(n, [line('Method', 140, 660, 40), line(['', 'speed', 'weight', 'price', 'length', 'height', 'depth'][n]!, 300, 660, 40)])), [], 'T').sections.flatMap(s => s.blocks))
    expect(got.match(/Method/g)).toHaveLength(6)
  })
})

test('a word that is divided before a hyphen of its own keeps both', () => {
  const join = hyphens(['nothing here'], false)
  expect(join('a career in rock-', 'and-roll photography')).toBe('a career in rock-and-roll photography')
  expect(join('it is pho-', 'tography')).toBe('it is photography')
})
test('a row of dots is a pause, and a sign for a missing letter is nothing', () => {
  expect(speechText('Methods . . . . . . . 12')).toBe('Methods, twelve'.replace('twelve', speechText('12')))
  expect(speechText('Filing status.......5')).toBe('Filing status, 5'); expect(speechText('Wait... what?')).toBe('Wait... what?'); expect(speechText('a\uFFFDb')).toBe('ab')
})

describe('articles', () => {
  const text = 'This is a long paragraph of an article about the weather, with commas, and enough of it to be found by the search. '.repeat(3)
  const article = (html: string) => importFile({ data: new TextEncoder().encode(html), name: 'https://a.example/post', format: 'article' } as never)
  test('a page that leaves out its html, head and body tags opens', async () => {
    const got = await article(`<!doctype html><meta charset=utf-8><title>Weather</title><p>${text}<p>${text}<p>The last one. ${text}`)
    expect(got.title).toBe('Weather'); expect(words(got.sections.flatMap(s => s.blocks))).toContain('The last one.')
  })
  test('only the name of the author is kept', async () => {
    const by = async (line: string) => (await article(`<html><head><title>W</title><meta name="author" content="${line}"></head><body><article><p>${text}</p><p>${text}</p></article></body></html>`)).author
    expect(await by('By Ada Park')).toBe('Ada Park'); expect(await by('Ada Park · 12 min')).toBe('Ada Park'); expect(await by('Ada Park on March 3, 2024')).toBe('Ada Park'); expect(await by('Byron May')).toBe('Byron May')
  })
  test('footnotes set as asides are kept', async () => {
    const got = await article(`<html><head><title>W</title></head><body><article><p>${text}</p><p>${text}</p><aside class="footnote" role="doc-footnote"><p>The note itself, which says where this comes from.</p></aside></article></body></html>`)
    expect(words(got.sections.flatMap(s => s.blocks))).toContain('The note itself')
  })
  test('the sign that links to a heading is not read', () => {
    expect(htmlToBlocks('<h2>Setup<a href="#setup">¶</a></h2><p>Go to <a href="#x">part 2</a>.</p>').blocks.map(b => b.text)).toEqual(['Setup', 'Go to part 2.'])
  })
})
