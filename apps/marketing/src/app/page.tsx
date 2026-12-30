// SPDX-License-Identifier: AGPL-3.0-only
import { Get, Shot } from '../components/parts.tsx'
import { Reader } from '../components/reader.tsx'
import { Sample } from '../components/sample.tsx'
import { Speech } from '../components/speech.tsx'
import { json, metadata as meta } from '../meta.ts'
import { money } from '../plans.ts'
import { SITE } from '../site.ts'
import { PLANS } from '../../../billing/src/plans.ts'

export const metadata = meta('/', SITE.title, 'Audre reads EPUB, PDF, Word and web pages aloud in a natural voice, on your own computer. Free, open source, no account.')
const FORMATS = [
  ['EPUB', '/epub-to-audio', 'Keeps chapters, pictures and the cover. Books locked with DRM cannot be opened.'],
  ['PDF', '/pdf-to-audio', 'Leaves out page numbers and repeated headers, and joins words split across lines. Reads scanned pages in English too, with some mistakes.'],
  ['Word', '/word-to-audio', 'Turns headings into chapters you can jump between. Opens .docx files.'],
  ['Web pages', '/website-to-audio', 'Paste an address. Audre keeps the article and drops the menus around it.'],
  ['Plain text', '/text-to-speech', 'Text, Markdown and HTML files, or anything you paste in.'],
] as const
const FAQ = [
  ['Is Audre really free?', <>Yes. The app that runs on your computer is free and complete, with no account and no listening limit. A paid cloud service will be for people who would rather not run anything themselves. It is not open yet. <a href="/pricing">See the prices</a></>],
  ['Does it work offline?', 'Yes. Audre downloads its voice once, about 107 MB. After that it needs no connection to read or to make audiobooks.'],
  ['What computer do I need?', <>It has been tested on Macs with Apple silicon. The core also passes its tests on Windows and Linux, but there is no download for them yet. Macs with Intel chips are not supported. <a href="/desktop">Details</a></>],
  ['Which languages does it read?', 'Audre’s own voices speak English, in American and British accents. It can also use the voices your device already has, which may cover many other languages.'],
  ['Can I sell or share the audiobooks I make?', <>Only if you have the right to. Audre claims no rights in your files or audio, and it cannot give you rights to someone else’s book. <a href="/copyright">How copyright works here</a></>],
] as const

export default function Home() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={json({ '@type': 'SoftwareApplication', name: 'Audre', url: SITE.url, applicationCategory: 'MultimediaApplication', operatingSystem: 'macOS', softwareVersion: '0.1.0', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher: { '@type': 'Organization', name: SITE.owner } })} />
    <section className="hero"><h1>Your books, read aloud. For free.</h1>
      <div><p>Audre is an audio reader for EPUB, PDF, Word and web pages. Its voice runs on your own computer, so there is no account, no meter and no upload.</p><p className="actions"><a className="button primary" href="/download">Get Audre</a><a href="#follow">See how it works</a></p></div></section>
    <section className="stage" aria-label="Listen to a sample"><Sample large /></section>

    <section className="band" id="follow"><div className="intro"><h2>Follow every word</h2><p>The app marks the sentence and the word being read, and the page moves with them. The recordings in this demo mark the sentence only. Click any sentence to start there. Audre keeps your place in every book, along with your bookmarks, highlights and notes.</p></div>
      <Reader /></section>

    <section className="band split"><div className="intro"><h2>It says what you would say</h2><p>Books are full of things nobody reads out loud. Audre skips citations and web addresses, reads prices and years the way people do, and lets you spell out names it gets wrong. Only the audio changes, never your text.</p><p>This box runs the same code as the app. Type anything: it stays in your browser.</p></div><Speech /></section>

    <section className="band"><div className="intro"><h2>Open what you already have</h2></div>
      <dl className="formats">{FORMATS.map(([name, href, text]) => <div key={name}><dt><a href={href}>{name}</a></dt><dd>{text}</dd></div>)}</dl></section>

    <section className="band split reverse"><div className="intro"><h2>Take it with you as an audiobook</h2><p>Export a chapter or a whole book as M4B or MP3, with chapter marks, and play it in any audiobook app. On an M4 Mac, a 21-minute recording took just under 3 minutes to make.</p><p>If you stop halfway, Audre keeps what it has finished and carries on from there. M4B and MP3 need FFmpeg, which is free to install.</p><p><a href="/audiobook-maker">Making audiobooks</a></p></div><Shot name="export" /></section>

    <section className="private"><div className="inner"><h2>Audre goes online for three things. You start all of them.</h2>
      <ol><li><b>Getting the voice.</b> One download, checked before it is used.</li><li><b>Fetching something you ask for.</b> A web page, a feed or a free book.</li><li><b>Using a service you connect.</b> An online voice or AI service, with your own key and a monthly limit, or a server to sync with.</li></ol>
      <p>No tracking, no usage reports, no training on your files. The test suite runs the reader with its internet access cut off. <a href="/security">How Audre handles your files</a></p></div></section>

    <section className="band"><div className="intro"><h2>Where it runs</h2></div>
      <div className="paths"><div><h3>On your computer</h3><p className="state yes">Works now</p><p>The whole reader, free, for any purpose. Use the Mac app, a browser on the same computer, or the command line. Put it on a home server to reach it from your other devices.</p><p><a href="/open-source">Open source</a> <a href="/self-hosted">Self-hosting</a></p></div>
        <div><h3>In our cloud</h3><p className="state">Not open yet</p><p>For listening on any device without running anything. From {money(PLANS[0]!.cents)} a month, with a clear allowance and no surprise charges. Nothing in the free app is held back to sell it.</p><p><a href="/cloud">The plan for Cloud</a> <a href="/pricing">Pricing</a></p></div></div><Get /></section>

    <section className="band questions"><div className="intro"><h2>Questions</h2><p><a href="/faq">All questions</a></p></div><div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>
  </>
}
