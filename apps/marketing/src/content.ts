// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { marked } from 'marked'
import { SITE } from './site.ts'

export interface Page { slug: string; title: string; heading: string; description: string; group: string; date?: string; body: string }
const ROOT = join(process.cwd(), 'src/content')
function load(folder: string): Page[] {
  return readdirSync(join(ROOT, folder)).filter(f => f.endsWith('.md')).sort().map(file => {
    const [, head = '', body = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(join(ROOT, folder, file), 'utf8')) ?? []
    const meta = Object.fromEntries(head.split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }))
    for (const key of ['title', 'heading', 'description', 'group']) if (!meta[key]) throw new Error(`${file} has no ${key}`)
    return { ...meta, slug: file.slice(0, -3), body } as Page
  })
}
export const pages = () => load('pages')
export const posts = () => load('blog').sort((a, b) => b.date!.localeCompare(a.date!))

export const anchor = (text: string) => text.toLowerCase().replace(/<[^>]+>|&[^;]+;|['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const curl = (s: string) => s.replace(/(^|[\s(])"/g, '$1“').replaceAll('"', '”').replace(/(^|[\s(])'/g, '$1‘').replaceAll("'", '’')
marked.use({ walkTokens(token) { if (token.type === 'text' && !('tokens' in token && token.tokens)) token.text = curl(token.text) }, renderer: {
  heading({ tokens, depth, text }) { return `<h${depth} id="${anchor(text)}">${this.parser.parseInline(tokens)}</h${depth}>` },
  // Wide tables scroll by themselves, and can be scrolled from the keyboard.
  table(token) { const row = (cells: typeof token.header, tag: string) => `<tr>${cells.map((c, i) => tag === 'th' && !c.text ? '<td></td>' : `<${tag}${tag === 'th' ? ' scope="col"' : i === 0 ? ' class="first"' : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`; return `<div class="table" tabindex="0" role="region" aria-label="Table: ${token.header.map(h => h.text).filter(Boolean).join(', ').replace(/[*"[\]]/g, '')}"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map(r => row(r, 'td')).join('')}</tbody></table></div>` },
  // GitHub opens beside the site, so nobody loses their place.
  link({ href, title, tokens }) { const quote = (s: string) => s.replace(/&(?!\w+;|#)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'), github = /^https:\/\/github\.com\//.test(href); return `<a href="${quote(href)}"${title ? ` title="${quote(title)}"` : ''}${github ? ' target="_blank" rel="noopener"' : ''}>${this.parser.parseInline(tokens)}${github ? '<span class="unseen"> (opens in a new tab)</span>' : ''}</a>` },
  code({ text }) { return `<pre tabindex="0"><code>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>` },
} })
/** Text is split at lines like [[sample]], which stand for a component. */
export type Part = { html: string } | { block: string; argument: string }
export function parts(body: string): Part[] {
  if (SITE.live && !SITE.legalFrom && body.includes('{effective}')) throw new Error('The privacy policy and terms are drafts. Set legalFrom in site.ts when they are approved.')
  const text = body.replaceAll('{owner}', SITE.owner).replaceAll('{effective}', SITE.legalFrom ? `**In effect from ${SITE.legalFrom}.**` : '**Draft of December 28, 2026.** It is not in force yet, and may change before Audre opens to the public.')
  return text.split(/^(\[\[.+\]\])$/m).filter(s => s.trim()).map(s => { const m = /^\[\[([a-z]+)(?::(.+))?\]\]$/.exec(s.trim()); return m ? { block: m[1]!, argument: m[2] ?? '' } : { html: marked.parse(s, { async: false }) } })
}
export const headings = (body: string) => [...body.matchAll(/^## (.+)$/gm)].map(m => ({ text: m[1]!.replace(/[*`]/g, ''), id: anchor(m[1]!) }))
