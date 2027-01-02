// SPDX-License-Identifier: AGPL-3.0-only
/** The header and foot of tlk.ai, for the reader that runs as a part of it. */
const SITE = 'https://tlk.ai'
export const Wordmark = () => <span className="wordmark">tlk<i>.</i>ai</span>
const PLACES: [string, string][] = [['/my-stations', 'My stations'], ['/books/library', 'Free books']]
export const SuiteBrand = () => <><a className="brand" href={SITE} aria-label="TLK.ai home"><Wordmark /></a>
  <nav className="suite-nav" aria-label="TLK.ai"><a className="away" href={`${SITE}/explore`}>Explore</a><a className="here" href="/#/" aria-label="Books, your library">Books</a>{PLACES.map(([path, label]) => <a key={path} className="away" href={SITE + path}>{label}</a>)}</nav></>
const LINKS: [string, string][] = [['/books', 'About Books'], ['/books/library', 'Free books'], ['/books/pricing', 'Reader pricing'], ['/books/docs', 'Help'], ['/explore', 'Stations'], ['/create', 'Create a station'], ['/books/privacy', 'Privacy'], ['/books/terms', 'Terms']]
export const SuiteFoot = () => <footer className="suite-foot"><Wordmark /><nav aria-label="More on TLK.ai">{LINKS.map(([path, label]) => <a key={path} href={SITE + path}>{label}</a>)}</nav></footer>
