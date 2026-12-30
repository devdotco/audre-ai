// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { buildDocument, columnNames, listSentences, readable, speechText, tableRows } from '@audre/document-format'
import { importFile } from '../src/index.ts'
import { htmlToBlocks } from '../src/html.ts'

const read = (html: string) => htmlToBlocks(html).blocks
const said = (html: string) => listSentences(buildDocument({ title: 't', sections: [{ title: 's', blocks: read(html) }] })).map(s => speechText(readable(s.text, s.block.kind, columnNames(s.block, s.start))))

test('an empty cell keeps its place, and the columns are named aloud', () => {
  const html = '<table><caption>Table 1. Harbors.</caption><thead><tr><th>Harbor</th><th>Boats</th><th>Cost</th></tr></thead><tbody><tr><th>Wick</th><td></td><td>$5</td></tr><tr><td>Oban</td><td>12</td><td></td></tr></tbody></table>'
  expect(read(html)).toEqual([{ kind: 'paragraph', text: 'Table 1. Harbors.' }, { kind: 'table', text: 'Harbor | Boats | Cost\nWick |  | $5\nOban | 12', header: true }])
  expect(said(html)).toEqual(['Table 1.', 'Harbors.', 'Harbor, Boats, Cost', 'Wick, Cost: 5 dollars', 'Oban, Boats: 12'])
})
test('wide and tall cells do not push others aside', () => {
  expect(read('<table><tr><th>Year</th><th>Sea</th><th>Land</th></tr><tr><td rowspan="2">1901</td><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr><tr><td colspan="2">Both</td><td>e</td></tr></table>')[0]!.text.split('\n')).toEqual(['Year | Sea | Land', '1901 | a | b', ' | c | d', 'Both |  | e'])
  const start = performance.now(); read(`<table>${'<tr><td colspan="99999999" rowspan="99999999">a</td><td>b</td></tr>'.repeat(3000)}</table>`); expect(performance.now() - start).toBeLessThan(2000)
})
test('names of columns are found only when there is one row of them', () => {
  expect(read('<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>')[0]).toEqual({ kind: 'table', text: 'a | b\nc | d' })
  expect(read('<table><thead><tr><th>a</th><th>b</th></tr><tr><th>c</th><th>d</th></tr></thead><tr><td>1</td><td>2</td></tr></table>')[0]).not.toHaveProperty('header')
  expect(read('<table><tr><td>a|b</td><td>c<br>d<p>e</p><p>f</p></td></tr></table>')[0]!.text).toBe('a¦b | c d e f')
})
test('a play, a page laid out in columns and prose in cells are read like any text', () => {
  const play = '<table epub:type="z3998:drama"><tr><td>The Cat</td><td><p>“Can I do anything for you?”</p></td></tr><tr><td>Montmorency</td><td><p>“No, thanks.”</p></td></tr></table>'
  expect(read(play).map(b => [b.kind, b.text])).toEqual([['paragraph', 'The Cat'], ['paragraph', '“Can I do anything for you?”'], ['paragraph', 'Montmorency'], ['paragraph', '“No, thanks.”']])
  const long = 'He counted the boats twice, as he did every night, and wrote the number in a small green book.'
  expect(read(`<table><tr><td>Keeper</td><td>${long}</td></tr><tr><td>Boy</td><td>${long}</td></tr></table>`).map(b => b.kind)).toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph'])
  for (const t of ['<table role="presentation"><tr><td>One.</td><td>Two.</td></tr></table>', '<table><tr><td>One.</td></tr><tr><td>Two.</td></tr></table>', '<table><tr><td>One.</td><td><table><tr><td>Two.</td></tr></table></td></tr></table>']) expect(read(t).map(b => b.text)).toEqual(['One.', 'Two.'])
})
test('Markdown tables, and tables read before this', async () => {
  const doc = buildDocument(await importFile({ data: new TextEncoder().encode('# T\n\n| Fish | Price |\n|---|---|\n| Cod. Fresh. | 3 |\n| | 4 |\n'), name: 'a.md' })), table = doc.sections[0]!.blocks.find(b => b.kind === 'table')!
  expect(tableRows(table)!.map(r => r.cells)).toEqual([['Fish', 'Price'], ['Cod. Fresh.', '3'], ['', '4']]); expect(table.header).toBe(true)
  // Older books have a sentence for each full stop. They are shown as before until they are read again.
  expect(tableRows({ kind: 'table', text: 'Cod. Fresh. | 3', sentences: [{ id: 0, start: 0, end: 4 }, { id: 1, start: 5, end: 15 }] })).toBeUndefined()
})
test('a web page that is mostly a table keeps the table and the words above it', async () => {
  const row = (i: number) => `<tr><td>Light number ${i}, on the north shore, first lit long ago</td><td>${1800 + i}</td><td></td><td>${10 + i} m</td></tr>`
  const page = `<!doctype html><html><head><title>Lights</title></head><body><nav><table class="navbox"><tr><th>More</th><td>Links</td></tr></table></nav><main><h1>Lights</h1><p>This is a list of the lights along the coast, with the year each one was first lit, as far as anyone has written it down.</p><table><tbody><tr><th>Name</th><th>Year</th><th>Keeper</th><th>Height</th></tr>${Array.from({ length: 60 }, (_, i) => row(i)).join('')}</tbody></table></main></body></html>`
  const { sections } = await importFile({ data: new TextEncoder().encode(page), name: 'https://a.example/lights', format: 'article' } as never), blocks = sections.flatMap(s => s.blocks), table = blocks.find(b => b.kind === 'table')!
  expect(blocks.some(b => b.text.startsWith('This is a list'))).toBe(true); expect(table.header).toBe(true); expect(table.text.split('\n')).toHaveLength(61); expect(table.text.split('\n')[1]).toBe('Light number 0, on the north shore, first lit long ago | 1800 |  | 10 m'); expect(blocks.some(b => /audre-table|Links/.test(b.text))).toBe(false)
})
