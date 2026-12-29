// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, vi } from 'vitest'
import { importFile } from '../src/index.ts'
import { fromTsv } from '../src/ocr.ts'
import { SCAN, scan } from './fixtures.ts'

const words = (d: Awaited<ReturnType<typeof importFile>>) => d.sections.flatMap(s => s.blocks.map(b => b.text)).join(' ')
test('a scan is refused with a hint, then read page by page without the internet', async () => {
  vi.stubGlobal('fetch', () => { throw new Error('network blocked') }); const data = scan(SCAN), seen: number[][] = []
  await expect(importFile({ data, name: 'a.pdf' })).rejects.toMatchObject({ scan: true, message: expect.stringContaining('probably a scan') })
  const d = await importFile({ data, name: 'a.pdf', scans: true }, { onPage: (done, total) => seen.push([done, total]) }); expect(seen).toEqual([[0, 2], [1, 2], [2, 2]])
  expect(words(d)).toBe(SCAN.map(p => p.join(' ')).join(' ')); expect(d.sections.map(s => s.title)).toEqual(['The Pool of Tears', 'Down the Hall']); expect(d.warnings).toEqual(['Read 2 scanned pages. Some words may be wrong.'])
}, 30_000)
test('only the pages without text are recognized, and the first try says how many there are', async () => {
  const text = 'This page has real text in it, and more than enough of it that nobody would take it for a stamp on a photograph of a page.', data = scan([text, SCAN[0]!])
  const first = await importFile({ data, name: 'b.pdf' }); expect(first.unread).toBe(1); expect(words(first)).toBe(text)
  const d = await importFile({ data, name: 'b.pdf', scans: true }); expect(d.unread).toBeUndefined(); expect(words(d)).toContain(text); expect(words(d)).toContain('Curiouser and curiouser!')
}, 30_000)
test('blank scans, cancelling, and files that are not scans', async () => {
  await expect(importFile({ data: scan([[], []]), name: 'c.pdf', scans: true })).rejects.toMatchObject({ scan: false, message: 'Audre found no words on the pages of this PDF.' })
  const stop = new AbortController(); await expect(importFile({ data: scan([...SCAN, ...SCAN]), name: 'd.pdf', scans: true }, { signal: stop.signal, onPage: () => stop.abort(new Error('enough')) })).rejects.toThrow('enough')
  expect(words(await importFile({ data: new TextEncoder().encode('Just text.'), name: 'e.txt', scans: true }))).toBe('Just text.')
}, 30_000)
test('doubtful words are dropped, and a line keeps one size of type', () => {
  const row = (...r: (string | number)[]) => r.join('\t'), tsv = [row(4, 1, 1, 1, 1, 0, 100, 100, 500, 40, -1), row(5, 1, 1, 1, 1, 1, 100, 100, 80, 40, 95, 'Big'), row(5, 1, 1, 1, 1, 2, 200, 100, 80, 30, 12, '~;'), row(4, 1, 1, 1, 2, 0, 100, 200, 500, 30, -1), row(5, 1, 1, 1, 2, 1, 100, 200, 80, 30, 90, 'sea'), 'broken'].join('\n')
  const seen = fromTsv(tsv, 2, 792); expect(seen.map(s => s.text)).toEqual(['Big', 'sea']); expect(seen[0]!.size).toBe(seen[1]!.size); expect(seen[0]).toMatchObject({ x: 50, y: 722, width: 40 }); expect(fromTsv('', 1, 1)).toEqual([])
})
