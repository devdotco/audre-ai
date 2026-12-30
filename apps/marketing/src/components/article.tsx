// SPDX-License-Identifier: AGPL-3.0-only
import { outline, WIDTHS, type Post } from '../articles.ts'
import { headings, parts, type Page } from '../content.ts'
import { json } from '../meta.ts'
import { SITE } from '../site.ts'
import { Parts } from './parts.tsx'

export function Article({ page, parent, wide, children }: { page: Page & Partial<Post>; parent?: [string, string]; /** Goes above the text, across the whole page. */ wide?: React.ReactNode; children?: React.ReactNode }) {
  const toc = page.html ? outline(page.html) : headings(page.body), path = `${parent ? parent[0] : ''}/${page.slug}`, trail: [string, string][] = [['/', 'Home'], ...(parent ? [parent] : []), [path, page.heading]]
  return <article className="article">
    <script type="application/ld+json" dangerouslySetInnerHTML={json({ '@type': 'BreadcrumbList', itemListElement: trail.map(([href, name], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE.url + href })) })} />
    {page.date && <script type="application/ld+json" dangerouslySetInnerHTML={json({ '@type': 'BlogPosting', headline: page.heading, description: page.description, datePublished: page.date, ...(page.updated ? { dateModified: page.updated } : {}), ...(page.image ? { image: SITE.url + page.image.src } : {}), url: SITE.url + path, author: page.author ? { '@type': 'Person', name: page.author.name, ...(page.author.job ? { jobTitle: page.author.job } : {}) } : { '@type': 'Organization', name: 'Audre', url: SITE.url }, publisher: { '@type': 'Organization', name: SITE.owner } })} />}
    <nav className="crumbs" aria-label="Breadcrumb"><ol>{trail.map(([href, name], i) => <li key={href}>{i < trail.length - 1 ? <a href={href}>{name}</a> : <span aria-current="page">{name}</span>}</li>)}</ol></nav>
    <header><h1>{page.heading}</h1><p className="lede">{page.description}</p>{page.date && <p className="date">{page.author && <>{page.author.name}, </>}<time dateTime={page.date}>{new Date(`${page.date}T12:00Z`).toLocaleDateString('en-US', { dateStyle: 'long' })}</time></p>}</header>
    {page.image && <img className="lead" {...page.image} alt={page.image.alt} sizes={WIDTHS} fetchPriority="high" />}
    {wide}
    <div className="columns"><div className="body">{page.html ? <div className="prose" dangerouslySetInnerHTML={{ __html: page.html }} /> : <Parts parts={parts(page.body)} />}{page.author?.about && <aside className="author" aria-label="About the author"><p><b>{page.author.name}</b>{page.author.job && `, ${page.author.job}`}</p><p>{page.author.about}</p></aside>}{children}</div>{toc.length > 2 && <nav className="toc" aria-label="On this page"><div><h2>On this page</h2>{toc.map(h => <a key={h.id} href={`#${h.id}`}>{h.text}</a>)}</div></nav>}</div>
  </article>
}
