// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A short list of public-domain books, and the facts each was cleared on. The book comes from Project Gutenberg
 * when someone asks for it, unchanged, license included. Audre keeps no copy. Rules: docs/CATALOG.md.
 */
export interface FreeBook {
  gutenberg: number; title: string; author: string
  /** The year the author died, and the year of first publication. Every other contributor to the text goes in `others`. */
  died: number; published: number; others?: { name: string; role: string; died: number }[]
  /** How the first real chapter is titled, so reading does not begin with the license. */
  start: string
  hours: number; checked: string
}
export const FREE_BOOKS: FreeBook[] = [
  { gutenberg: 11, title: 'Alice’s Adventures in Wonderland', author: 'Lewis Carroll', died: 1898, published: 1865, start: 'CHAPTER I.', hours: 2.2, checked: '2026-12-28' },
  { gutenberg: 43, title: 'The Strange Case of Dr. Jekyll and Mr. Hyde', author: 'Robert Louis Stevenson', died: 1894, published: 1886, start: 'STORY OF THE DOOR', hours: 2.8, checked: '2026-12-28' },
  { gutenberg: 35, title: 'The Time Machine', author: 'H. G. Wells', died: 1946, published: 1895, start: 'I. Introduction', hours: 3.5, checked: '2026-12-28' },
  { gutenberg: 55, title: 'The Wonderful Wizard of Oz', author: 'L. Frank Baum', died: 1919, published: 1900, others: [{ name: 'W. W. Denslow', role: 'illustrator', died: 1915 }], start: 'Chapter I ', hours: 4, checked: '2026-12-28' },
  { gutenberg: 84, title: 'Frankenstein', author: 'Mary Shelley', died: 1851, published: 1818, start: 'Letter 1', hours: 7.7, checked: '2026-12-28' },
  { gutenberg: 174, title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', died: 1900, published: 1890, start: 'THE PREFACE', hours: 7.8, checked: '2026-12-28' },
  { gutenberg: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', died: 1930, published: 1892, start: 'I. A SCANDAL', hours: 10, checked: '2026-12-28' },
  { gutenberg: 205, title: 'Walden', author: 'Henry David Thoreau', died: 1862, published: 1854, start: 'Economy', hours: 11.4, checked: '2026-12-28' },
]
/** Our own free library, for the hosted service. The app on a person's computer does not contact us by itself, so it does not offer this. */
export const LIBRARY_CATALOG = 'https://tlk.ai/books/opds.xml'
/** A book sent here by the button on its page. Any other address is only filled in. The library was at audre.ai before it moved, and still answers there. */
export const fromLibrary = (url: string | undefined): boolean => /^https:\/\/(audre\.ai|tlk\.ai\/books)\/library\/[a-z0-9-]+\.epub$/.test(url ?? '')
export const bookAddress = (b: FreeBook) => `https://www.gutenberg.org/ebooks/${b.gutenberg}.epub3.images`
/** The sentence where the first real chapter begins, or 0 if the book has changed. */
export function firstSentence(sections: { title: string; blocks: { sentences: { id: number }[] }[] }[], start: string): number { return sections.find(s => s.title.startsWith(start))?.blocks.flatMap(b => b.sentences)[0]?.id ?? 0 }
