// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { importFile } from '../src/index.ts'
import { letterOf, published } from '../src/glyphs.ts'

const TEXT = ['Copyright 2014. The founders of AT&T don\'t agree (or so they say) about 1+1=2.', 'Barnes & Noble sold “naïve” books in the café, and nobody minded the rain at all.', 'It was a warm evening and the old lamp was still burning beside the window.']
const usual = new Map(Array.from({ length: 184 }, (_, i) => [letterOf(i + 3), i + 3]))
/** A PDF whose font has only shape numbers and no list of letters. */
function numbered(lines: string[], number: (c: string) => number, real = ''): Uint8Array {
  const stream = lines.map((l, i) => `BT /F1 12 Tf 72 ${700 - i * 14} Td <${[...l].map(c => number(c).toString(16).padStart(4, '0')).join('')}> Tj ET`).join('\n') + (real ? `\nBT /F2 12 Tf 72 500 Td (${real}) Tj ET` : '')
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R/F2 8 0 R>>>>/Contents 4 0 R>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type0/BaseFont/ABCDEF+Hidden/Encoding/Identity-H/DescendantFonts[6 0 R]>>', '<</Type/Font/Subtype/CIDFontType2/BaseFont/ABCDEF+Hidden/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/DW 500/FontDescriptor 7 0 R>>',
    '<</Type/FontDescriptor/FontName/ABCDEF+Hidden/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>']
  let out = '%PDF-1.4\n'; const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return at }), xref = out.length
  return new Uint8Array(Buffer.from(`${out}xref\n0 9\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 9/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, 'latin1'))
}
const words = async (data: Uint8Array) => (await importFile({ data, name: 'a.pdf' })).sections.flatMap(s => s.blocks).map(b => b.text).join(' ')

test('a font without letters is read by the usual order of its shapes, with nothing lost', async () => {
  expect(await words(numbered(TEXT, c => usual.get(c)!, 'This line is ordinary.'))).toBe(`${TEXT.join(' ')} This line is ordinary.`)
})
test('a font in an unknown order is never read out as nonsense', async () => {
  const seen: string[] = [], own = (c: string) => { if (!seen.includes(c)) seen.push(c); return seen.indexOf(c) + 1 }
  await expect(importFile({ data: numbered(TEXT, own), name: 'a.pdf' })).rejects.toMatchObject({ scan: true })
  expect(await words(numbered(TEXT, own, 'This line is ordinary.'))).toBe('This line is ordinary.')
})

test('numbers, signs and small capitals that an old font keeps at private places are read', () => {
  const at = (from: number, text: string, first: number) => [...text].map(c => String.fromCharCode(from + c.charCodeAt(0) - first)).join(''), old = (n: string) => at(0xf643, n, 48)
  expect(published(`In mid-${old('2005')}, \uF653${old('460')} billion and \uF64E${old('14')} billion, or ${old('67')}\uF642`)).toBe('In mid-2005, $460 billion and €14 billion, or 67%')
  expect(published(`${at(0xf730, '1987', 48)} ${at(0xf761, 'NATO', 65)} GLASS\uF6BASTEAGALL DRINK\uF6B0ING\uF6B1`)).toBe('1987 NATO GLASS-STEAGALL DRINK[ING]')
  expect(published('\uF0B7 a bullet and 12 words \uF8EE')).toBe('\uF0B7 a bullet and 12 words \uF8EE')
})
