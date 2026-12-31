// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { layoutToSections, toLines, type Line, type Page } from '../src/pdf.ts'

const item = (text: string, x: number, y: number, size = 9) => ({ text, x, y, width: text.length * size * 0.5, size })
const SAY = ['The survey was carried out in the spring by', 'teams who went from door to door, and each of', 'them asked the same questions of everyone at', 'home, so that the answers could be compared']
const prose = (n: number, top: number, x = 60) => Array.from({ length: n }, (_, i) => item(SAY[i % 4]!, x, top - i * 12, 10))
const row = (cells: string[], xs: number[], y: number) => cells.flatMap((c, i) => c ? [item(c, xs[i]!, y)] : [])
const table = (rows: string[][], xs: number[], top: number, step = 16) => rows.flatMap((r, i) => row(r, xs, top - i * step))
const page = (number: number, items: ReturnType<typeof item>[]): Page => ({ number, width: 612, height: 792, lines: toLines(items) as Line[] })
const read = (...pages: ReturnType<typeof item>[][]) => layoutToSections(pages.map((p, i) => page(i + 1, p)), [], 'T').sections.flatMap(s => s.blocks) as { kind: string; text: string; header?: boolean; page?: number }[]
const tables = (...pages: ReturnType<typeof item>[][]) => read(...pages).filter(b => b.kind === 'table')

const TOWNS = [['Town', 'Men', 'Women', 'Share'], ['Wick', '1,204', '1,310', '12.5%'], ['Oban', '980', '', '9.1%'], ['Fort William', '2,411', '2,502', '24.0%'], ['Kirkwall', '1,877', '1,903', '18.8%']], XS = [60, 200, 280, 360]
const LINES = 'Town | Men | Women | Share\nWick | 1,204 | 1,310 | 12.5%\nOban | 980 |  | 9.1%\nFort William | 2,411 | 2,502 | 24.0%\nKirkwall | 1,877 | 1,903 | 18.8%'

describe('tables in a PDF', () => {
  test('rows, columns, an empty cell and the names of the columns', () => {
    const got = tables([...prose(6, 720), item('Table 1: People', 60, 630, 10), ...table(TOWNS, XS, 610), ...prose(6, 500)])
    expect(got).toHaveLength(1); expect(got[0]).toMatchObject({ text: LINES, header: true, page: 1 })
  })
  test('the text around it stays text, whole and in order', () => {
    const got = read([...prose(6, 720), item('Table 1: People', 60, 630, 10), ...table(TOWNS, XS, 610), ...prose(6, 500)])
    expect(got.filter(b => b.kind !== 'table').map(b => b.text).join(' ').match(/The survey was/g)).toHaveLength(4)
    expect(got.filter(b => b.kind !== 'table').some(b => b.text.includes('1,204'))).toBe(false)
  })
  test('a table beside text is read on its own', () => {
    const small = [['Town', 'Men', 'Women', 'All'], ['Wick', '12', '13', '25'], ['Oban', '98', '91', '189'], ['Kirkwall', '18', '19', '37'], ['Fort', '24', '25', '49']]
    const got = tables([...prose(20, 720), item('Table 1: People', 330, 720, 10), ...table(small, [330, 400, 450, 510], 700), ...prose(12, 610, 330)])
    expect(got.map(t => t.text)).toEqual([small.map(r => r.join(' | ')).join('\n')])
  })
  test('a name over several columns is said with each of them', () => {
    const got = tables([...prose(6, 720), item('Table 1: People', 60, 630, 10), item('Counted in 1990', 200, 612), item('Counted in 2000', 330, 612), ...table([['Town', 'Men', 'Women', 'Men', 'Women'], ['Wick', '1', '2', '3', '4'], ['Oban', '5', '6', '7', '8'], ['Fort', '9', '10', '11', '12']], [60, 200, 250, 330, 380], 598), ...prose(6, 500)])
    expect(got[0]!.text.split('\n')).toEqual(['Town | Counted in 1990 Men | Counted in 1990 Women | Counted in 2000 Men | Counted in 2000 Women', 'Wick | 1 | 2 | 3 | 4', 'Oban | 5 | 6 | 7 | 8', 'Fort | 9 | 10 | 11 | 12'])
  })
  test('a name on two lines is one name', () => {
    const got = tables([...prose(6, 720), item('Table 1: Homes', 60, 630, 10), ...table([['Kind', 'Homes', 'Share']], [60, 280, 360], 610), ...row(['Rented from a public', '', ''], [60, 280, 360], 592), ...row(['body', '120', '10%'], [60, 280, 360], 582), ...table([['Owned', '900', '75%'], ['Other', '180', '15%']], [60, 280, 360], 564), ...prose(6, 500)])
    expect(got[0]!.text).toContain('Rented from a public body | 120 | 10%')
  })
  test('one that goes on over the page is one table, with the names of its columns once', () => {
    const [head, ...rest] = TOWNS as [string[], ...string[][]]
    const got = tables([...prose(40, 720).slice(0, 38), item('Table 1: People', 60, 200, 10), ...table([head, ...rest.slice(0, 3)], XS, 180)], [...table([head, ...rest.slice(3)], XS, 730), ...prose(20, 690)])
    expect(got).toHaveLength(1); expect(got[0]!.text).toBe(LINES)
    const without = tables([...prose(38, 720), item('Table 1: People', 60, 200, 10), ...table([head, ...rest.slice(0, 3)], XS, 180)], [...table(rest.slice(3), XS, 730), ...prose(20, 690)])
    expect(without.map(t => t.text)).toEqual([LINES])
  })
  test('a title and names alone at the bottom of a page go with their table', () => {
    const got = tables([...prose(38, 720), item('Table 1: People', 60, 120, 10), ...table(TOWNS.slice(0, 1), XS, 100)], [...table(TOWNS.slice(1), XS, 730), ...prose(20, 640)])
    expect(got.map(t => t.text)).toEqual([LINES])
  })
  test('a line in a cell does not make a cell', () => {
    expect(tables([...prose(6, 720), item('Table 1: People', 60, 630, 10), ...table([TOWNS[0]!, ['A|B', '1', '2', '3'], ...TOWNS.slice(1)], XS, 610), ...prose(6, 500)])[0]!.text).toContain('A¦B | 1 | 2 | 3')
  })
})

// A table is passed over while listening, so text taken for one would not be heard.
describe('what is not a table', () => {
  const none = (items: ReturnType<typeof item>[]) => expect(tables(items)).toEqual([])
  test('text in one column or in two', () => { none(prose(50, 720)); none([...prose(50, 720), ...prose(50, 720, 330)]) })
  test('a list of contents', () => none([item('Contents', 60, 720, 14), ...Array.from({ length: 14 }, (_, i) => [item(`The chapter about town ${i}`, 60, 690 - i * 16), item(`${i * 9 + 3}`, 500, 690 - i * 16)]).flat()]))
  test('a numbered list', () => none([...prose(6, 720), ...Array.from({ length: 8 }, (_, i) => [item(`${i + 1}.`, 60, 630 - i * 14, 10), item('Ask everyone at home the same thing', 84, 630 - i * 14, 10)]).flat(), ...prose(6, 480)]))
  test('names of authors side by side', () => none([item('A paper about towns', 180, 720, 16), ...table([['Ann Smith', 'Bo Jones', 'Cy Brown'], ['Wick College', 'Oban College', 'Fort College'], ['ann@example.org', 'bo@example.org', 'cy@example.org']], [80, 250, 420], 690), ...prose(30, 620)]))
  test('formulas', () => none([...prose(6, 720), ...table([['x = 1', 'y = 2', '(1)'], ['x = 3', 'y = 4', '(2)'], ['x = 5', 'y = 6', '(3)']], [120, 260, 480], 620), ...prose(6, 540)]))
})

test('a page of many small pieces does not take long', () => {
  const many = Array.from({ length: 2900 }, (_, i) => item(`${i % 97}`, 40 + (i % 29) * 19, 780 - Math.floor(i / 29) * 7, 6)), started = Date.now()
  tables(many); expect(Date.now() - started).toBeLessThan(4000)
})
