// SPDX-License-Identifier: AGPL-3.0-only
import { SaxesParser } from 'saxes'
import type { RawAsset, RawDocument, RawSection } from '@audre/document-format'
import { ImportError } from './error.ts'
import { htmlToBlocks } from './html.ts'
import { readZip } from './zip.ts'

interface Xml { name: string; attrs: Record<string, string>; children: Xml[]; text: string }

/** Forgiving XML tree with prefixes removed. saxes never expands custom entities. */
function parseXml(source: string): Xml {
  const root: Xml = { name: '', attrs: {}, children: [], text: '' }, stack = [root]
  const parser = new SaxesParser(), local = (n: string) => n.slice(n.indexOf(':') + 1).toLowerCase()
  parser.on('error', () => {})
  parser.on('opentag', tag => {
    if (stack.length > 200) throw new ImportError('This book has an invalid structure.')
    const node: Xml = { name: local(tag.name), attrs: Object.fromEntries(Object.entries(tag.attributes).map(([k, v]) => [k.toLowerCase(), String(v)])), children: [], text: '' }
    stack.at(-1)!.children.push(node); stack.push(node)
  })
  parser.on('closetag', () => { if (stack.length > 1) stack.pop() })
  parser.on('text', text => { for (const node of stack) node.text += text })
  parser.write(source).close()
  return root
}
const all = (node: Xml, name: string): Xml[] => node.children.flatMap(c => [...(c.name === name ? [c] : []), ...all(c, name)])
const clean = (s?: string) => s?.replace(/\s+/g, ' ').trim() || undefined

/** Archive-relative path. ".." cannot climb out, and nothing is read from disk. */
export function resolvePath(base: string, href: string): string {
  let path = href.split(/[?#]/)[0]!
  try { path = decodeURIComponent(path) } catch { /* keep the literal name */ }
  const out = path.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const part of path.split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part) }
  return out.join('/')
}

const IMAGES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }

export function parseEpub(data: Uint8Array): RawDocument {
  const files = readZip(data), decoder = new TextDecoder()
  const byLowerName = new Map([...files.keys()].map(k => [k.toLowerCase(), k]))
  const file = (path: string) => files.get(path) ?? files.get(byLowerName.get(path.toLowerCase()) ?? '')
  const read = (path: string) => { const f = file(path); return f && decoder.decode(f) }

  const encryption = read('META-INF/encryption.xml')
  if (encryption) {
    // Font obfuscation is common and harmless. Anything else means DRM.
    const methods = all(parseXml(encryption), 'encryptionmethod').map(m => m.attrs['algorithm'] ?? '')
    if (methods.some(m => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/i.test(m))) throw new ImportError('This book is protected by DRM. Audre can only open books without it.')
  }
  const container = read('META-INF/container.xml')
  const opfPath = container && all(parseXml(container), 'rootfile')[0]?.attrs['full-path']
  const opfSource = opfPath && read(opfPath)
  if (!opfPath || !opfSource) throw new ImportError('This file is not a valid EPUB book.')
  const opf = parseXml(opfSource)
  const manifest = new Map(all(opf, 'item').map(i => [i.attrs['id'] ?? '', { path: resolvePath(opfPath, i.attrs['href'] ?? ''), type: i.attrs['media-type'] ?? '', properties: i.attrs['properties'] ?? '' }]))
  const types = new Map([...manifest.values()].map(i => [i.path, i.type]))

  const nav = [...manifest.values()].find(i => /\bnav\b/.test(i.properties))
  const ncx = manifest.get(all(opf, 'spine')[0]?.attrs['toc'] ?? '') ?? [...manifest.values()].find(i => i.type === 'application/x-dtbncx+xml')
  const toc: { path: string; anchor: string; label: string }[] = []
  const addEntry = (base: string, href?: string, label?: string) => {
    if (href && clean(label)) toc.push({ path: resolvePath(base, href), anchor: decodeAnchor(href), label: clean(label)! })
  }
  const navSource = nav && read(nav.path), ncxSource = ncx && read(ncx.path)
  if (nav && navSource) {
    const navs = all(parseXml(navSource), 'nav')
    const main = navs.find(n => (n.attrs['epub:type'] ?? n.attrs['type']) === 'toc') ?? navs[0]
    if (main) for (const a of all(main, 'a')) addEntry(nav.path, a.attrs['href'], a.text)
  }
  if (!toc.length && ncx && ncxSource) for (const point of all(parseXml(ncxSource), 'navpoint')) {
    addEntry(ncx.path, point.children.find(c => c.name === 'content')?.attrs['src'], point.children.find(c => c.name === 'navlabel')?.text)
  }

  const assets = new Map<string, RawAsset>()
  const useImage = (path: string): string | undefined => {
    const known = assets.get(path); if (known) return known.name
    const mime = types.get(path) ?? '', bytes = file(path)
    if (!bytes || !IMAGES[mime]) return undefined
    const name = `image-${assets.size + 1}.${IMAGES[mime]}`
    assets.set(path, { name, mime, data: bytes })
    return name
  }

  const sections: RawSection[] = []
  let missing = 0
  for (const ref of all(opf, 'itemref')) {
    const item = manifest.get(ref.attrs['idref'] ?? '')
    if (!item || ref.attrs['linear'] === 'no' || item === nav) continue
    const source = read(item.path)
    if (source === undefined) { missing++; continue }
    const { blocks, anchors } = htmlToBlocks(source, src => /^[a-z]+:/i.test(src) ? undefined : useImage(resolvePath(item.path, src)))
    const starts = new Map<number, string>()
    for (const entry of toc) {
      if (entry.path !== item.path) continue
      const at = entry.anchor ? anchors.get(entry.anchor) ?? 0 : 0
      if (!starts.has(at)) starts.set(at, entry.label)
    }
    blocks.forEach((block, i) => {
      const label = starts.get(i)
      if (label !== undefined) sections.push({ title: label, blocks: [] })
      else if (i === 0 && (!sections.length || !toc.length)) sections.push({ title: clean(blocks.find(b => b.kind === 'heading')?.text) ?? '', blocks: [] })
      sections.at(-1)!.blocks.push(block)
    })
  }
  if (!sections.some(s => s.blocks.some(b => b.kind !== 'image'))) throw new ImportError('No readable text was found in this book.')

  const meta = (name: string) => clean(all(opf, 'metadata')[0]?.children.find(c => c.name === name)?.text)
  const coverId = all(opf, 'meta').find(m => m.attrs['name'] === 'cover')?.attrs['content']
  const coverItem = [...manifest.values()].find(i => /cover-image/.test(i.properties)) ?? manifest.get(coverId ?? '')
  const coverData = coverItem && IMAGES[coverItem.type] ? file(coverItem.path) : undefined
  const author = meta('creator'), language = meta('language')
  return {
    title: meta('title') ?? 'Untitled', ...(author ? { author } : {}), ...(language ? { language } : {}), sections, assets: [...assets.values()],
    ...(coverData ? { cover: { name: `cover.${IMAGES[coverItem!.type]}`, mime: coverItem!.type, data: coverData } } : {}),
    warnings: missing ? [`${missing} part${missing > 1 ? 's' : ''} listed in this book could not be found in the file.`] : [],
  }
}
function decodeAnchor(href: string): string {
  const anchor = href.split('#')[1] ?? ''
  try { return decodeURIComponent(anchor) } catch { return anchor }
}
