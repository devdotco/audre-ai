// SPDX-License-Identifier: AGPL-3.0-only
import { shelf, text, titled } from '../../../../library.ts'
import { metadata } from '../../../../meta.ts'
type Props = { params: Promise<{ book: string; chapter: string }> }
export const dynamicParams = false
export const generateStaticParams = () => shelf().flatMap(b => b.chapters.map(c => ({ book: b.id, chapter: c.slug })))
const find = async ({ params }: Props) => { const { book, chapter } = await params, b = shelf().find(x => x.id === book)!, at = b.chapters.findIndex(c => c.slug === chapter); return { b, at, c: text(book)[at]! } }
/** The same words are at Standard Ebooks and elsewhere. Search engines get the page about the book, not every chapter. */
export const generateMetadata = async (props: Props) => { const { b, c, at } = await find(props); return { ...metadata(`/books/${b.id}/${c.slug}`, titled(c.title, b.title), `${c.title}, part ${at + 1} of ${b.chapters.length} of ${b.title} by ${b.author}. Read it here, free.`), robots: { index: false, follow: true } } }
export default async function Reading(props: Props) {
  const { b, c, at } = await find(props), before = b.chapters[at - 1], after = b.chapters[at + 1]
  return <article className="article reading" lang={b.language}>
    <nav className="crumbs" aria-label="Breadcrumb" lang="en"><ol><li><a href="/books">Free books</a></li><li><a href={`/books/${b.id}`}>{b.title}</a></li><li><span aria-current="page">{c.title}</span></li></ol></nav>
    <header>{c.part && <p className="part">{c.part}</p>}<h1>{c.title}</h1></header>
    <div className="page" dangerouslySetInnerHTML={{ __html: c.html }} />
    <nav className="turn" aria-label="Chapters" lang="en">{before ? <a href={`/books/${b.id}/${before.slug}`} rel="prev"><span>Previous</span> {before.title}</a> : <a href={`/books/${b.id}`}><span>Back to</span> {b.title}</a>}{after ? <a href={`/books/${b.id}/${after.slug}`} rel="next"><span>Next</span> {after.title}</a> : <a href="/books"><span>The end</span> More free books</a>}</nav>
  </article>
}
