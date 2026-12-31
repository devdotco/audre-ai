// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { rules, type Rules } from '../src/art.ts'
import { asks, boxes, choices, numbered, settle } from '../src/form.ts'
import { layoutToSections, toLines, type Line } from '../src/pdf.ts'

const line = (text: string, x: number, y: number, size = 8): Line => ({ text, x, right: x + text.length * size * 0.5, y, size })
const across = (at: number, from = 36, to = 576) => ({ at, from, to }), down = (at: number, from: number, to: number) => ({ at, from, to })
const NONE: Rules = { across: [], down: [], checks: [] }
/** The top of a tax form: a name at the left, and boxes of different widths beside it. */
const lines = () => [
  line('Certificate of Withholding', 200, 740, 14), line('OMB No. 1545-0074', 500, 740),
  line('Step 1:', 36, 690, 10), line('Enter', 36, 675, 10), line('Personal', 36, 663, 10), line('Information', 36, 651, 10),
  line('(a)', 98, 697), line('First name and middle initial', 112, 697), line('Last name', 280, 697), line('(b)', 480, 697), line('Social security number', 494, 697),
  line('Address', 98, 673), line('Does your name', 480, 675), line('match the name on', 480, 667), line('your card?', 480, 659),
  line('City or town, state, and ZIP code', 98, 649),
  line('This certificate is for the employer, and is to be kept with the other papers of the firm.', 36, 625),
]
const form: Rules = { across: [across(708), across(684, 94, 576), across(660, 94, 475), across(636)], down: [down(475, 636, 756), down(94, 636, 708), down(274, 684, 708)], checks: [] }
const read = (l: Line[], r: Rules) => layoutToSections([{ number: 1, width: 612, height: 792, lines: l, rules: r }], [], 'Form').sections.flatMap(s => s.blocks)

describe('forms', () => {
  test('each box is read by itself, with the name of its part first', () => {
    expect(read(lines(), form).map(b => b.text)).toEqual(['Certificate of Withholding', 'OMB No. 1545-0074', 'Step 1: Enter Personal Information', '(a) First name and middle initial', 'Last name', '(b) Social security number', 'Address', 'City or town, state, and ZIP code', 'Does your name match the name on your card?', 'This certificate is for the employer, and is to be kept with the other papers of the firm.'])
  })
  test('a page without boxes is left as it was', () => {
    expect(boxes(lines(), NONE)).toBeUndefined(); expect(boxes(lines(), { ...NONE, across: [across(708), across(636)] })).toBeUndefined()
    // A line that crosses words divides nothing.
    expect(boxes(lines(), { ...form, down: [down(130, 600, 756), down(300, 600, 756)] })).toBeUndefined()
  })
  test('choices with a square to check are apart, and one that wraps stays whole', () => {
    const into = new Map<Line, Line>(), square = (x: number, y: number) => ({ x, right: x + 8, y: y - 1, top: y + 7 })
    const all = [line('5', 36, 100), line('Single', 60, 100), line('REQUEST', 120, 100), line('INVITATION', 200, 100), line('FOR QUOTE', 120, 91), line('FOR BID', 200, 91), line('Head of household', 60, 80)]
    const out = settle({ lines: all, label: false }, { ...NONE, checks: [square(50, 100), square(110, 100), square(190, 100), square(50, 80)] }, into)
    expect(out.map(l => l.text)).toEqual(['5 Single', 'REQUEST FOR QUOTE', 'INVITATION FOR BID', 'Head of household']); expect(out.every(l => l.fresh)).toBe(true); expect(into.size).toBe(3)
  })
  test('a sentence with places to write in stays a sentence', () => {
    const out = read([...lines(), line('My fees are $', 36, 610), line('for travel and $', 150, 610), line('for services.', 280, 610)], form)
    expect(out.at(-1)!.text).toContain('My fees are $ for travel and $ for services.')
  })
  test('the number of a box and the dollar sign in it are not read', () => {
    const out = read([...lines().slice(0, -1), line('Enter the total of all that you expect to be paid', 36, 620), line('4(a)', 480, 620), line('$', 510, 620)], { ...form, across: [...form.across, across(612)], down: [...form.down, down(475, 612, 636), down(504, 612, 636)] })
    expect(out.filter(b => b.kind === 'formula').map(b => b.text).join(' ')).toBe('4(a) $'); expect(out.filter(b => b.kind !== 'formula').map(b => b.text).join(' ')).not.toMatch(/\$|4\(a\)/)
  })
  test('frames beside each other are read one after the other, and what is under one stays with it', () => {
    // Drawn with round corners, so that the sides are shorter than the frame.
    const rules: Rules = { across: [across(700, 36, 390), across(560, 36, 390), across(700, 430, 556), across(620, 430, 556), across(610, 430, 556), across(550, 430, 556)], down: [down(36, 560, 700), down(390, 560, 700), down(416, 634, 686), down(570, 634, 686), down(416, 562, 598), down(570, 562, 598)], checks: [] }
    const all = [line('Quarterly Return', 200, 740), line('Employer number', 45, 684), line('Name', 45, 664), line('Trade name', 45, 640), line('Address', 45, 610), line('City', 82, 575), line('Read the instructions first.', 36, 551),
      line('Report for this Quarter', 428, 684), line('January to March', 440, 664), line('April to June', 440, 648), line('July to September', 440, 632), line('Type of filer', 428, 598), line('Agent', 440, 580), line('Other', 440, 562)]
    expect(boxes(all, rules)!.map(p => p.lines.map(l => l.text))).toEqual([['Quarterly Return'], ['Employer number', 'Name', 'Trade name', 'Address', 'City'], ['Read the instructions first.'], ['Report for this Quarter', 'January to March', 'April to June', 'July to September'], ['Type of filer', 'Agent', 'Other']])
  })
  test('lines whose number is said again at the right are read row by row', () => {
    const row = (n: string, what: string, y: number) => [line(n, 98, y), line(what, 116, y), line(n, 480, y)], all = [...row('1a', 'Total wages', 600), ...row('2a', 'Tax-exempt interest', 588), line('2b', 340, 588), line('Taxable interest', 358, 588), ...row('3a', 'Qualified dividends', 576), line('3b', 340, 576), line('Ordinary dividends', 358, 576), line('Income', 36, 600), line('Attach forms here.', 36, 580, 5)]
    expect(numbered(all)).toBe(true); expect(numbered(all.slice(0, 6))).toBe(false)
    const rows = { ...form, across: [...form.across, across(614)] }, parts = boxes([...lines(), ...all], rows)!.filter(p => p.lines.some(l => all.includes(l))); expect(parts.map(p => p.label)).toEqual([true, false]); expect(parts[0]!.lines.map(l => l.text)).toEqual(['Income', 'Attach forms here.'])
    expect(read([...lines(), ...all], rows).filter(b => b.kind === 'paragraph').slice(-5).map(b => b.text)).toEqual(['1a Total wages', '2a Tax-exempt interest', '2b Taxable interest', '3a Qualified dividends', '3b Ordinary dividends'])
  })
  test('the lines of a choice belong together, also when its square is beside the middle of them', () => {
    const square = (y: number) => ({ x: 98, right: 107, y: y - 4, top: y + 5 }), into = new Map<Line, Line>()
    const all = [line('SMALL BUSINESS', 110, 632), line('HUBZONE SMALL', 110, 621.2), line('BUSINESS', 110, 612.8), line('VETERAN-OWNED', 110, 603.2), line('SMALL BUSINESS', 110, 594.8), line('(SDVOSB)', 110, 586.4)]
    expect(choices(all, { ...NONE, checks: [square(634), square(619), square(619), square(597)] }, into).map(l => l.text)).toEqual(['SMALL BUSINESS', 'HUBZONE SMALL BUSINESS', 'VETERAN-OWNED SMALL BUSINESS (SDVOSB)']); expect(into.size).toBe(3)
  })
  test('the number of a line near the bottom is not the number of the page', () => {
    const out = read([...lines(), line('9', 36, 40), line('Total income', 54, 40), line('2', 300, 20)], form).map(b => b.text); expect(out).toContain('9 Total income'); expect(out).not.toContain('2')
  })
  test('a line on the page ends a line of text', () => {
    const items = [{ text: 'Date', x: 100, y: 50, width: 20, size: 8 }, { text: 'Phone', x: 126, y: 50, width: 25, size: 8 }]
    expect(toLines(items).map(l => l.text)).toEqual(['Date Phone']); expect(toLines(items, [down(123, 40, 70)]).map(l => l.text)).toEqual(['Date', 'Phone'])
  })
  test('pages that ask for a name and an address are looked at more closely', () => {
    expect(asks([{ text: 'First name' }, { text: 'Last name' }, { text: 'City' }, { text: 'ZIP code' }])).toBe(true)
    expect(asks([{ text: 'She walked through the city in the state she was in.' }])).toBe(false)
  })
  test('where many lines begin above each other is an edge', () => {
    const OPS = { constructPath: 4, stroke: 20 }, path = (y: number, x: number) => [20, [[0, x, y, 1, 576, y]], [x, y, 576, y]], view = [0, 0, 612, 792], at = (ys: number[]) => rules(ys.map(() => 4).concat(4), [...ys.map(y => path(y, 93)), path(400, 36)], OPS, view).down
    expect(at([500, 480, 460, 440])).toEqual([{ at: 92.5, from: 426, to: 514 }]); expect(at([500, 480, 460])).toEqual([])
  })
  test('straight lines are found in what is painted, and pieces that meet are one', () => {
    const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, endPath: 5, clip: 9, eoClip: 10, stroke: 20, fill: 21 }, view = [0, 0, 612, 792]
    const path = (points: number[], op = 20) => { const xs = points.filter((_, i) => i % 3 === 1), ys = points.filter((_, i) => i % 3 === 2); return [op, [points], [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] }
    const found = rules([4, 4, 4, 4, 4, 4], [path([0, 36, 700, 1, 200, 700]), path([0, 199, 700, 1, 576, 700]), path([0, 94, 600, 1, 94, 700]), path([0, 100, 610, 1, 108, 610, 1, 108, 618, 1, 100, 618]), path([0, 50, 500, 1, 500, 500, 1, 500, 501, 1, 50, 501], 21), path([0, 36, 90, 1, 576, 90], 5)], OPS, view)
    expect(found.across).toEqual([{ at: 500.5, from: 50, to: 500 }, { at: 700, from: 36, to: 576 }]); expect(found.down).toEqual([{ at: 94, from: 600, to: 700 }]); expect(found.checks).toHaveLength(1)
    // A page made to be slow.
    const t = performance.now(); rules([4], [path(Array.from({ length: 60_000 }, (_, i) => [1, i % 600, (i * 7) % 700]).flat())], OPS, view); boxes(Array.from({ length: 1400 }, (_, i) => line('First name', i % 500, i % 700)), { ...form, across: Array.from({ length: 1400 }, (_, i) => across(i / 2)), down: Array.from({ length: 1400 }, (_, i) => down(i / 3, 0, 700)) }); expect(performance.now() - t).toBeLessThan(4000)
  })
})
