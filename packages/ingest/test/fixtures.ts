// SPDX-License-Identifier: AGPL-3.0-only
import { createCanvas } from '@napi-rs/canvas'
import { strToU8, zipSync, type Zippable } from 'fflate'

export const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))

export function epub(chapters: Record<string, string>, { nav = '', extra = {} as Zippable, manifest = '' } = {}): Uint8Array {
  const names = Object.keys(chapters)
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),
    'OEBPS/book.opf': strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>The Test &amp; Book</dc:title><dc:creator>A. Writer</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="img" href="img/a.png" media-type="image/png" properties="cover-image"/>${manifest}${names.map((n, i) => `<item id="c${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${names.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`),
    'OEBPS/nav.xhtml': strToU8(`<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${nav}</ol></nav></body></html>`),
    'OEBPS/img/a.png': png,
    ...Object.fromEntries(names.map(n => [`OEBPS/${n}`, strToU8(chapters[n]!)])),
    ...extra,
  })
}

export interface Run { x: number; y: number; size: number; text: string }
/** A small real PDF, so the tests go through pdf.js itself. */
export function pdf(pages: Run[][]): Uint8Array {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>']
  for (const [i, runs] of pages.entries()) {
    const stream = runs.map(r => `BT /F1 ${r.size} Tf ${r.x} ${r.y} Td (${r.text.replace(/[()\\]/g, '\\$&')}) Tj ET`).join('\n')
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${stream.length}>>stream\n${stream}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return at })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

/** A PDF whose pages are photographs of text, as a scanner makes them. An empty list is a blank page, and a string is a page with real text. */
export function scan(pages: (string[] | string)[]): Uint8Array {
  const objects: Buffer[] = [Buffer.from('<</Type/Catalog/Pages 2 0 R>>'), Buffer.from(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}]>>`), Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>')]
  const stream = (head: string, data: Buffer) => Buffer.concat([Buffer.from(`<<${head}/Length ${data.length}>>stream\n`), data, Buffer.from('\nendstream')])
  for (const [i, lines] of pages.entries()) {
    const canvas = createCanvas(1275, 1650), g = canvas.getContext('2d'); g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, 1275, 1650); g.fillStyle = '#2a2a2a'
    if (typeof lines !== 'string') lines.forEach((l, n) => { g.font = `${n ? 26 : 46}px sans-serif`; g.fillText(l, 150, 200 + n * 42 + (n ? 40 : 0)) })
    objects.push(Buffer.from(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>/XObject<</I ${6 + i * 3} 0 R>>>>/Contents ${5 + i * 3} 0 R>>`), stream('', Buffer.from(typeof lines === 'string' ? `BT /F1 8 Tf 72 600 Td (${lines}) Tj ET` : 'q 612 0 0 792 0 0 cm /I Do Q')), stream('/Type/XObject/Subtype/Image/Width 1275/Height 1650/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode', canvas.toBuffer('image/jpeg', 85)))
  }
  const parts = [Buffer.from('%PDF-1.4\n')], offsets: number[] = []; let at = parts[0]!.length
  objects.forEach((o, i) => { offsets.push(at); const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj`), o, Buffer.from('endobj\n')]); parts.push(b); at += b.length })
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`)); return new Uint8Array(Buffer.concat(parts))
}
export const SCAN = [['The Pool of Tears', 'Curiouser and curiouser! cried Alice, who was so much', 'surprised that for the moment she quite forgot how to', 'speak good English.'], ['Down the Hall', 'She was now more than nine feet high, and she took up', 'the little golden key and hurried off to the door.']]
