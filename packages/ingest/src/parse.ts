// SPDX-License-Identifier: AGPL-3.0-only
import { Readability } from '@mozilla/readability'
import { zipSync } from 'fflate'
import { parseHTML } from 'linkedom'
import mammoth from 'mammoth'
import { marked } from 'marked'
import { parse, serialize } from 'parse5'
import type { RawAsset, RawDocument } from '@audre/document-format'
import { parseEpub } from './epub.ts'
import { ImportError } from './error.ts'
import { htmlToBlocks, sectionize } from './html.ts'
import { parsePdf } from './pdf.ts'
import { plainBlocks } from './plain.ts'
import { withNumbers } from './word.ts'
import { readZip } from './zip.ts'

/** The part of a page that is worth reading. Where a table is most of the page, the search returns its rows without the table around them, and nothing else. Then the tables are set aside, the text is found, and they are put back. */
function findArticle(source: string) {
  // Tags may be left out of a page. Browsers put them back, and so does this.
  const html = tidy(serialize(parse(source)))
  const search = (page: ReturnType<typeof parseHTML>['document']) => new Readability(page as unknown as Document).parse()
  const { document } = parseHTML(html), found = search(document)
  if (!found?.content || !/<t(?:body|head|r)\b/i.test(found.content.split(/<table\b/i)[0]!)) return found
  const { document: again } = parseHTML(html), aside: string[] = []
  // The boxes of links around an article are tables too.
  for (const t of [...again.querySelectorAll('table')]) if (t.querySelector('th') && !t.querySelector('table') && !t.closest('nav, footer, aside, [role=navigation], .navbox, .infobox, .sidebar')) { const mark = again.createElement('p'); mark.textContent = `audre-table-${aside.push(t.outerHTML) - 1}-`; t.replaceWith(mark) }
  const text = search(again), back = (c: string) => c.replace(/audre-table-(\d+)-/g, (_, n: string) => aside[+n] ?? '')
  return text?.content?.includes('audre-table-') ? { ...text, content: back(text.content) } : { ...found, content: `<table>${found.content.replace(/<\/?(?:div|section|article)\b[^>]*>/gi, '')}</table>` }
}

/** What the search for the article would trip over: old font tags, which divide a line, and footnotes, which it takes for something beside the text. */
function tidy(html: string): string {
  if (!/<font\b|doc-(?:foot|end)note|<aside\b[^>]*footnote/i.test(html)) return html
  const { document } = parseHTML(html)
  const rename = (from: Element, to: string) => { const el = document.createElement(to); for (const a of [...from.attributes]) el.setAttribute(a.name, a.value); el.append(...from.childNodes); from.replaceWith(el); return el }
  for (const f of [...document.querySelectorAll('font')]) rename(f, 'span')
  for (const f of [...document.querySelectorAll('aside')]) if (/footnote|endnote/.test(`${f.getAttribute('role') ?? ''} ${f.getAttribute('class') ?? ''}`)) rename(f, 'div').removeAttribute('class')
  return document.toString()
}
/** Only the name. Pages often add "By", a date or a job after it. */
function authorOf(byline: string | null | undefined): string | undefined {
  const name = byline?.replace(/\s+/g, ' ').trim().replace(/^(?:written\s)?by:?\s/i, '').split(/\s?[·|•]\s?|\s?(?:on\s)?(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?\s\d{1,2},?\s\d{4}|\s?\d{4}-\d\d-\d\d/i).map(p => p.trim()).find(Boolean)
  return name && name.length < 200 ? name.replace(/[,;–—-]+$/, '').trim() || undefined : undefined
}

export type Format = 'epub' | 'pdf' | 'docx' | 'markdown' | 'text' | 'html' | 'article'
export interface ParseInput { data: Uint8Array; name: string; format?: Format; /** Also read pages that are pictures. Slow. */ scans?: boolean }

/** Decided by content. The name only separates the plain text formats. */
export function detectFormat(data: Uint8Array, name: string): Format {
  const head = new TextDecoder('latin1').decode(data.subarray(0, 1024))
  if (head.includes('%PDF-')) return 'pdf'
  if (head.startsWith('PK')) {
    const names = readZipNames(data)
    if (names.has('META-INF/container.xml')) return 'epub'
    if (names.has('word/document.xml')) return 'docx'
    throw new ImportError('Audre can open EPUB, PDF, Word (.docx), Markdown, HTML and text files.')
  }
  if (/^BOOKMOBI/.test(head.slice(60))) throw new ImportError('Kindle files are not supported. Try an EPUB version.')
  if (data.subarray(0, 8192).includes(0) && !/^(\xFF\xFE|\xFE\xFF)/.test(head)) throw new ImportError('Audre can open EPUB, PDF, Word (.docx), Markdown, HTML and text files.')
  // Text has no control characters beyond spacing, and a book file that is not one inside is damaged.
  const named = /\.(epub|pdf|docx)$/i.exec(name)?.[1]?.toLowerCase()
  if (named) throw new ImportError(`This is not a readable ${named === 'epub' ? 'EPUB' : named === 'pdf' ? 'PDF' : 'Word'} file. It may be damaged.`)
  if (!/^(\xFF\xFE|\xFE\xFF)/.test(head) && /[\x01-\x08\x0E-\x1A]/.test(head)) throw new ImportError('Audre can open EPUB, PDF, Word (.docx), Markdown, HTML and text files.')
  if (/\.(md|markdown)$/i.test(name)) return 'markdown'
  if (/\.x?html?$/i.test(name) || /^\s*(<!doctype html|<html)/i.test(head)) return 'html'
  return 'text'
}
const readZipNames = (data: Uint8Array) => new Set(readZip(data).keys())

function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return new TextDecoder('windows-1252').decode(data) }
}

export function parseText(text: string, title: string): RawDocument {
  const blocks = plainBlocks(text)
  if (!blocks.length) throw new ImportError('This file is empty.')
  return { title, sections: sectionize(blocks, title) }
}

/** Footnotes are not part of Markdown itself, but most programs that write it have them: "[^1]" in the text, and "[^1]: …" below. */
function footnoted(text: string): string {
  const names = [...new Set([...text.matchAll(/^\[\^([^\]\s]{1,40})\]:/gm)].map(m => m[1]!))], number = (name: string) => names.indexOf(name) + 1
  return names.length ? text.replace(/^\[\^([^\]\s]{1,40})\]:[^\S\n]*(.*(?:\n(?:[^\S\n]+\S.*))*)/gm, (_, name: string, words: string) => `\n<aside role="doc-footnote">\n\n${number(name)}\\. ${words.replace(/\n\s+/g, ' ')}\n\n</aside>\n`)
    .replace(/\[\^([^\]\s]{1,40})\]/g, (all, name: string) => number(name) ? `<sup><a href="#">${number(name)}</a></sup>` : all) : text
}

function fromHtml(html: string, title: string, assets: RawAsset[] = [], numbers = true): RawDocument {
  const content = htmlToBlocks(html, src => assets.find(a => a.name === src)?.name, numbers)
  if (!content.blocks.some(b => b.kind !== 'image')) throw new ImportError('No readable text was found.')
  const h1 = content.blocks.filter(b => b.kind === 'heading' && b.level === 1)
  const name = content.title ?? (h1.length === 1 ? h1[0]!.text : title)
  return { title: name, sections: sectionize(content.blocks, name), assets }
}

export async function parseDocument({ data, name, format, scans }: ParseInput, onPage?: (done: number, total: number) => void): Promise<RawDocument> {
  const title = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled'
  switch (format ?? detectFormat(data, name)) {
    case 'epub': return parseEpub(data)
    case 'pdf': return parsePdf(data, title, scans ? onPage ?? (() => {}) : undefined)
    case 'text': return parseText(decodeText(data), title)
    case 'markdown': return fromHtml(await marked.parse(footnoted(decodeText(data).replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, ''))), title)
    case 'html': return fromHtml(decodeText(data), title)
    case 'docx': {
      // Packed again from what was checked, because the sizes written in the file may be false, and mammoth believes them.
      const files = readZip(data); let numbered: Uint8Array | undefined
      // Rules too odd to follow are no reason to refuse the words.
      try { numbered = withNumbers(files) } catch { /* read without numbers */ }
      if (numbered) files.set('word/document.xml', numbered)
      const checked = Buffer.from(zipSync(Object.fromEntries(files), { level: 0 }))
      const assets: RawAsset[] = [], extension: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }
      const { value } = await mammoth.convertToHtml({ buffer: checked }, { convertImage: mammoth.images.imgElement(async image => {
        const kind = extension[image.contentType]
        if (!kind) return { src: '' }
        const asset = { name: `image-${assets.length + 1}.${kind}`, mime: image.contentType, data: new Uint8Array(await image.readAsBuffer()) }
        assets.push(asset)
        return { src: asset.name }
      }) }).catch((cause: unknown) => { throw new ImportError('This Word file is damaged or could not be read.', { cause }) })
      return fromHtml(value, title, assets, false)
    }
    case 'article': {
      const article = findArticle(decodeText(data))
      if (!article?.content || !article.textContent?.trim()) throw new ImportError('No article was found on that page.')
      const parsed = fromHtml(article.content, title), heading = article.title?.replace(/\s+/g, ' ').trim() || title, author = authorOf(article.byline)
      return { ...parsed, title: heading, ...(author ? { author } : {}), ...(article.lang ? { language: article.lang } : {}) }
    }
  }
}
