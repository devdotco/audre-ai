// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { drawn, labels, PICTURE } from '../src/art.ts'
import { parseDocument } from '../src/parse.ts'

const enc = (s: string) => new TextEncoder().encode(s)
type Say = [text: string, x: number, y: number, size?: number]
/** A PDF of one page with text and drawings. */
function pdf(says: Say[], draw: string): Uint8Array {
  const stream = `${draw}\nBT\n${says.map(([t, x, y, size = 10]) => `/F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${t.replace(/[()\\]/g, '\\$&')}) Tj`).join('\n')}\nET`
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'; const at = parts.map((p, i) => { const n = out.length; out += `${i + 1} 0 obj${p}endobj\n`; return n }), from = out.length
  return enc(`${out}xref\n0 6\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${from}\n%%EOF`)
}
const SAY = ['The survey was carried out in the spring by teams who went from door to door, and', 'each of them asked the same questions of everyone who was at home on that day, so', 'that the answers could be compared with those of the years before and the years after.']
const prose = (n: number, top: number): Say[] => Array.from({ length: n }, (_, i) => [SAY[i % 3]!, 72, top - i * 13] as Say)
const read = async (says: Say[], draw: string) => (await parseDocument({ data: pdf(says, draw), name: 'a.pdf' })).sections.flatMap(s => s.blocks)
const heard = (blocks: { kind: string; text: string }[]) => blocks.filter(b => b.kind !== 'formula').map(b => b.text).join(' ')

const AXES = '100 400 m 100 560 l S 100 400 m 400 400 l S 120 400 40 90 re f 200 400 40 120 re f 280 400 40 60 re f'
const CHART: Say[] = [['Share of adults', 72, 566, 8], ['High school', 118, 388, 8], ['Some college', 196, 388, 8], ['College degree', 276, 388, 8], ['52', 130, 494, 8], ['71', 210, 524, 8], ['38', 290, 464, 8]]

describe('the words of a picture in a PDF', () => {
  test('are kept apart from the text, in one piece', async () => {
    const got = await read([...prose(6, 740), ['Figure 1. Adults who own a home, by schooling', 72, 584], ...CHART, ['Note: Among all adults.', 72, 366, 8], ...prose(6, 340)], AXES)
    const chart = got.filter(b => b.kind === 'formula'); expect(chart).toHaveLength(1)
    for (const [t] of CHART) { expect(chart[0]!.text).toContain(t); if (!/^\d/.test(t)) expect(heard(got)).not.toContain(t) }
    expect(heard(got)).toContain('Figure 1. Adults who own a home, by schooling'); expect(heard(got)).toContain('Note: Among all adults.')
    expect(heard(got).match(/The survey was carried out/g)).toHaveLength(4)
  })
  test('with the title below', async () => {
    const got = await read([...prose(6, 740), ...CHART, ['Figure 1. Adults who own a home, by schooling', 72, 366], ...prose(6, 340)], AXES)
    expect(heard(got)).not.toContain('Some college'); expect(heard(got)).toContain('by schooling')
  })
  test('a diagram that is all words', async () => {
    const boxes = [[100, 500, 'Mail server'], [250, 500, 'Firewall'], [400, 500, 'Internet'], [250, 430, 'User workstation']] as const
    const got = await read([...prose(6, 740), ...boxes.map(([x, y, t]): Say => [t, x + 6, y + 14, 9]), ['Figure 2: How they are joined', 72, 400], ...prose(6, 370)], boxes.map(([x, y]) => `${x} ${y} 90 34 re S`).join(' ') + ' 190 517 m 250 517 l S 340 517 m 400 517 l S 295 500 m 295 464 l S')
    for (const [, , t] of boxes) expect(heard(got)).not.toContain(t)
  })
})

// The words of a picture are passed over while listening, so text taken for them would not be heard.
describe('what is read as before', () => {
  test('text in a shaded box, and a list in one', async () => {
    const got = await read([...prose(4, 740), ['Figure 3. What we asked', 72, 660], ...prose(6, 630), ['• A short item', 90, 545], ['• Another item', 90, 532], ...prose(6, 480)], '0.9 g 66 520 480 125 re f 0 g')
    expect(heard(got).match(/The survey was carried out/g)).toHaveLength(6); expect(heard(got)).toContain('A short item')
  })
  test('a page with no title of a picture', async () => {
    expect(heard(await read([...prose(6, 740), ['Some college', 196, 388], ...prose(6, 340)], AXES))).toContain('Some college')
  })
  test('what is only talked about', () => {
    for (const t of ['Figure 1. Adults', 'Fig. 2: Results', 'FIGURE 3-1 Parts', 'Chart 4', 'Exhibit A-2: Costs', 'Figure 5 (a) Before', 'Figure 1-3']) expect(PICTURE.test(t), t).toBe(true)
    for (const t of ['Figure 3 shows that', 'Figures are rounded', 'Map the area', 'figure it out', 'Diagram of a house', 'Chart 5 was drawn by hand']) expect(PICTURE.test(t), t).toBe(false)
  })
})

describe('where a page is drawn on', () => {
  const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, endPath: 5, paintImageXObject: 6, paintFormXObjectBegin: 7, paintFormXObjectEnd: 8, clip: 9, eoClip: 10 }, view = [0, 0, 612, 792], path = (box: number[], how = 20) => [how, [], box]
  test('moved and scaled drawings, pictures, and nothing for what only cuts', () => {
    expect(drawn([1, 3, 4, 2], [null, [2, 0, 0, 2, 100, 100], path([0, 0, 50, 60]), null], OPS, view)).toEqual([{ x: 96, y: 96, right: 204, top: 222 }])
    expect(drawn([1, 3, 6, 2], [null, [120, 0, 0, 90, 60, 60], ['i', 1, 1], null], OPS, view)).toHaveLength(1)
    expect(drawn([4], [path([100, 100, 200, 200], 5)], OPS, view)).toEqual([])
  })
  test('the whole page, a line across and a line between columns are not pictures', () => expect(drawn([4, 4, 4], [path([0, 0, 612, 792]), path([72, 500, 540, 500]), path([306, 60, 306, 730])], OPS, view)).toEqual([]))
  test('a page made to be slow does not take long, and odd numbers do no harm', () => {
    const n = 400_000, started = Date.now(), ops = Array.from({ length: n }, () => 4), box = path([1, 1, 500, 450]), args = Array.from({ length: n }, () => box)
    drawn(ops, args, OPS, view); expect(drawn([4, 3, 4], [path([NaN, 0, 9, 9]), [Infinity, 0, 0, 1, 0, 0], path([1, 1, 90, 90])], OPS, view)).toEqual([]); expect(drawn([4], [path([1, 1, 90, 90])], OPS, [0, 0, 1e9, 1e9])).toEqual([])
    const lines = Array.from({ length: 2900 }, (_, i) => ({ text: i % 9 ? `the ${i} of a row and` : `Figure ${i}. A title`, x: (i % 20) * 30, right: (i % 20) * 30 + 28, y: 780 - Math.floor(i / 20) * 5, size: 9 })), art = Array.from({ length: 300 }, (_, i) => ({ x: i, y: i, right: i + 90, top: i + 90 }))
    labels(lines, art, 10); expect(Date.now() - started).toBeLessThan(6000)
  })
})
