// SPDX-License-Identifier: AGPL-3.0-only
import { OPDS_TYPE } from '../../../../../packages/catalog/src/opds.ts'
import { Article } from '../../components/article.tsx'
import { Shelf } from '../../components/shelf.tsx'
import { pages } from '../../content.ts'
import { dated, length, shelf } from '../../library.ts'
import { metadata as meta } from '../../meta.ts'
import { SITE } from '../../site.ts'
const CATALOG = `
## These books in another reading app

Many reading apps can follow a catalog in the OPDS format. Give yours this address: [${SITE.url}/books/opds.xml](/books/opds.xml). In Audre, open **Add**, then **Feeds and book catalogs**.
`
const page = () => { const p = pages().find(x => x.slug === 'books')!, n = shelf().length; return n ? { ...p, title: 'Free books to read and hear', heading: 'Free books', description: `${n} classics that are free of copyright. Read them here, download them, or let Audre read them to you. No account needed.`, body: p.body.replace(/^The \*\*Add\*\* window[^\n]*\n/m, 'We add books slowly, because a person checks the rights of each one. For everything else, these places work well with Audre. Choose the EPUB version where there is one.\n') + CATALOG } : p }
export const generateMetadata = async () => { const p = page(); const m = meta('/books', `${p.title} | Audre`, p.description); return shelf().length ? { ...m, alternates: { ...m.alternates, types: { [OPDS_TYPE]: [{ url: '/books/opds.xml', title: 'Free books from Audre' }] } } } : m }
export default function Books() {
  const books = shelf()
  return <Article page={page()} wide={books.length ? <><Shelf books={books.map(b => ({ id: b.id, title: b.title, author: b.author, year: dated(b), hours: b.hours, length: length(b.hours), summary: b.summary, genres: b.genres, cover: !!b.cover }))} /><h2 className="more" id="more">More places for free books</h2></> : undefined} />
}
