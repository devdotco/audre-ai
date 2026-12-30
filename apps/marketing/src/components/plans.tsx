// SPDX-License-Identifier: AGPL-3.0-only
import { books, money, type Offer } from '../plans.ts'

export function Plans({ offers }: { offers: Offer[] }) {
  return <section className="plans" aria-label="Plans">
    <div><h2>Audre</h2><p className="price"><b>$0</b> for good</p><p>The whole reader, on your own computer. No account, no listening limit.</p>
      <ul><li>Unlimited listening</li><li>All voices, and audiobook export</li><li>Works offline, and reads scanned pages</li></ul><p><a className="button primary" href="/download">Get Audre</a></p></div>
    {offers.map(o => <div key={o.id}><h2>{o.name}</h2><p className="price"><b>{money(o.cents)}</b> a month</p><p>{o.id === 'pro' ? 'The same service, for people who listen most days.' : 'We run it for you, so your library opens in any browser.'}</p>
      <ul><li>{o.hours} hours of new speech a month</li><li>About {books(o.hours)} long books a month</li><li>{o.storageGigabytes} GB for books and audiobooks</li></ul>
      <p>{o.buy ? <a className="button" href={o.buy}>{`Choose ${o.name}`}</a> : <span className="state">Not for sale right now</span>}</p></div>)}
  </section>
}

const Yes = 'Yes'
export function Compare({ offers }: { offers: Offer[] }) {
  const each = (f: (o: Offer) => string) => offers.map(f), same = (s: string) => offers.map(() => s)
  const groups: [string, [string, string, ...string[]][]][] = [
    ['Cost', [
      ['Price', '$0', ...each(o => `${money(o.cents)} a month`)],
      ['For each hour of new speech', '$0', ...each(o => `About ${Math.round(o.cents / o.hours)}¢, if you use them all`)],
      ['Charges for going over', 'None', ...same('None. New speech stops')],
      ['Sales tax', 'None', ...same('Added at checkout where it is owed')],
    ]],
    ['Listening', [
      ['New speech', 'No limit', ...each(o => `${o.hours} hours a month`)],
      ['In books of 80,000 words', 'No limit', ...each(o => `About ${books(o.hours)} a month`)],
      ['Voices', '29, in English', ...same('The same 29')],
      ['Marks each word as it is spoken', Yes, ...same(Yes)],
      ['Your own key for an online voice', Yes, ...same('Yes. It does not use your hours')],
      ['Questions about a book, with your own AI service', Yes, ...same('Yes. It does not use your hours')],
      ['Works offline', Yes, ...same('Books you save on a device')],
    ]],
    ['Books', [
      ['EPUB, PDF, Word, web pages, text', Yes, ...same(Yes)],
      ['Scanned PDFs, printed in English', 'No limit', ...same('600 pages a month')],
      ['RSS feeds and book catalogs', Yes, ...same(Yes)],
      ['Largest file', '250 MB', ...same('100 MB')],
      ['Space', 'Your own disk', ...each(o => `${o.storageGigabytes} GB`)],
      ['Audiobooks with chapters, M4B and MP3', Yes, ...same('Yes. They use hours and space')],
    ]],
    ['Your library', [
      ['Where it is kept', 'On your computer', ...same('On our servers')],
      ['Opens on', 'That computer, or your own server', ...same('Any device with a browser')],
      ['Sync with the app', 'With a server you run', ...same(Yes)],
      ['Notes, highlights, folders and tags', Yes, ...same(Yes)],
      ['Take everything with you', Yes, ...same('Yes, as a backup the app opens')],
      ['API', 'On your computer', ...same('Yes, and messages to your server')],
      ['Account', 'None', ...same('Email and password, or a passkey, with optional two-step sign-in')],
    ]],
  ]
  return <div className="table compare" tabIndex={0} role="region" aria-label="Table: everything in each plan"><table>
    <thead><tr><td></td><th scope="col">Audre</th>{offers.map(o => <th scope="col" key={o.id}>{o.name}</th>)}</tr></thead>
    {groups.map(([name, rows]) => <tbody key={name}><tr><th scope="rowgroup" colSpan={offers.length + 2}>{name}</th></tr>{rows.map(([what, ...cells]) => <tr key={what}><th scope="row">{what}</th>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>)}
  </table></div>
}
