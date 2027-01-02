// SPDX-License-Identifier: AGPL-3.0-only
import { Copy, Cover } from '../../../components/shelf.tsx'
import { ancient, dated, length, shelf, titled } from '../../../library.ts'
import { json, metadata } from '../../../meta.ts'
import { SITE } from '../../../site.ts'
type Props = { params: Promise<{ book: string }> }
export const dynamicParams = false
export const generateStaticParams = () => shelf().map(b => ({ book: b.id }))
const find = async ({ params }: Props) => { const { book } = await params; return shelf().find(b => b.id === book)! }
export const generateMetadata = async (props: Props) => { const b = await find(props); return metadata(`/books/${b.id}`, titled(b.title, b.author), `${b.summary} Read ${b.title} free, download it, or hear it with Audre.`) }
const size = (n: number) => n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`, list = (names: string[]) => new Intl.ListFormat('en-US').format(names)
/** An author or translator who also wrote the notes is just that. */
const did = (roles: string[]) => { const more = roles.filter(r => r !== 'dedication'); return ['author', 'translator'].find(r => roles.includes(r)) ?? list(more.length ? more : roles) }
export default async function Book(props: Props) {
  const b = await find(props), file = `/library/${b.id}.epub`, trail: [string, string][] = [['/', 'Home'], ['/books', 'Free books'], [`/books/${b.id}`, b.title]]
  return <article className="article book">
    <script type="application/ld+json" dangerouslySetInnerHTML={json({ '@type': 'Book', name: b.title, author: { '@type': 'Person', name: b.author }, ...(ancient(b) ? {} : { datePublished: String(b.year) }), inLanguage: b.language, description: b.summary, genre: b.genres, url: `${SITE.url}/books/${b.id}`, isAccessibleForFree: true, ...(b.cover ? { image: `${SITE.url}/library/${b.id}.jpg` } : {}), encoding: { '@type': 'MediaObject', encodingFormat: 'application/epub+zip', contentUrl: SITE.url + file } })} />
    <script type="application/ld+json" dangerouslySetInnerHTML={json({ '@type': 'BreadcrumbList', itemListElement: trail.map(([href, name], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE.url + href })) })} />
    <nav className="crumbs" aria-label="Breadcrumb"><ol>{trail.map(([href, name], i) => <li key={href}>{i < 2 ? <a href={href}>{name}</a> : <span aria-current="page">{name}</span>}</li>)}</ol></nav>
    <div className="opening"><Cover id={b.id} title={b.title} author={b.author} cover={!!b.cover} eager />
      <div><h1>{b.title}</h1><p className="by">{b.author}, {dated(b)}</p><p className="lede">{b.summary}</p>
        <p className="actions"><a className="button primary" href={`/books/${b.id}/${b.start}`}>Start reading</a><a className="button" href={file} download>Download EPUB, {size(b.bytes)}</a></p>
        <p className="facts">About {length(b.hours)} to hear. {b.words.toLocaleString('en-US')} words. {list(b.genres)}.</p></div></div>
    <div className="pair"><section aria-labelledby="hear"><h2 id="hear">Hear it</h2><p>There is no recording to play here yet. Audre can read the book to you.</p><h3>On your computer, free</h3><ol><li><a href="/download">Get Audre</a>, and open it.</li><li>Choose <b>Add</b>, and paste this book’s address.</li></ol><p className="actions"><Copy address={SITE.url + file} /></p><h3>In your browser, with a paid plan</h3><p><a href="/cloud">TLK.ai Books</a> keeps the book and your place in it on every device.</p><p className="actions"><a className="button" href={`${SITE.app}/?${new URLSearchParams({ title: b.title, url: SITE.url + file })}`}>Add to TLK.ai Books</a></p></section>
      <section aria-labelledby="chapters"><h2 id="chapters">Chapters</h2><ol className="chapters">{b.chapters.map(c => <li key={c.slug}>{c.part && <span>{c.part}</span>}<a href={`/books/${b.id}/${c.slug}`}>{c.title}</a></li>)}</ol></section></div>
    <section className="rights" aria-labelledby="rights"><h2 id="rights">Why this book is free</h2>
      <p>{ancient(b) ? `It was written around ${b.year}, and this translation was published in ${b.latest}.` : `It was first published in ${b.year}.`} {list(b.people.map(p => `${p.name} (${did(p.roles)}) died in ${p.died}`))}. That puts it in the public domain in the United States, and in countries that protect a work for up to 80 years after death. A few protect it for longer, so check the rules where you live.</p>
      <p>The text was prepared by the volunteers of <a href={b.page}>Standard Ebooks</a>, who give their work away under CC0. They have not endorsed Audre. {b.cover ? `The cover is a painting by ${b.cover.by}.` : 'We made the cover, because the painting on theirs may still be protected.'} You may copy and share this book. <a href="/copyright">Something wrong? Tell us</a></p></section>
  </article>
}
