---
title: What works today
heading: What works today
description: Audre is version 0.1.0. This list separates what has been tested from what has not. Last checked on December 30, 2026.
group: resources
---
## Tested and working

| | How it was checked |
|---|---|
| Opening EPUB, PDF, Word, HTML, Markdown and text | Automatic tests on Mac, Windows and Linux |
| Passing over footnotes, formulas and lists of references in papers | Eleven real papers, looked through by hand. At least one footnote was missed, and some scraps of formulas are still read |
| Listening, resuming, notes, folders, tags and search | Browser tests with the real voice, on Mac and Linux |
| Reading with no internet | Tests on a Mac with outgoing traffic blocked |
| Saying numbers, dates, money and shortened words as people do, in English | 23 books and 11 papers compared before and after, and eight sentences written down by a separate speech recognizer. Some forms are still said oddly |
| Poems, numbered lists, page numbers and chapters in older books | Automatic tests, and 69 files compared before and after: our 23 free books, 20 sample EPUBs and 26 old web and text editions |
| The numbers of sections, clauses and lists in Word files | Compared with LibreOffice’s numbers in 34 files, most of them contracts. Not compared with Word itself |
| Columns, tables beside text, side labels, margin notes and running headers in PDFs | Automatic tests, and 22 papers and 99 public reports, guides, laws, forms and books compared before and after. Pages with many charts are still partly mixed up |
| Forms in PDFs, box by box | Automatic tests, and 68 public forms, most of them from the IRS, compared before and after, 65 of them also with the reading order their authors put in for screen readers. Boxes set close together without lines, and lists in more than two parts, can be mixed up. Not in scans |
| Tables in EPUB, Word, Markdown and web pages | Automatic and browser tests, and three books and three web pages by hand |
| Words in the charts and diagrams of PDFs | 252 made-up pictures and 28 public files. Only pictures with a title such as "Figure 2". Not in scans |
| Tables in PDFs | 240 made-up tables and 160 pages with tables side by side, compared cell by cell, and 28 public papers, reports, laws, forms and books. Wide tables, tables side by side without titles and tables full of sentences can stay as text or be mixed up. Not in scans |
| Marking each word as it is spoken | Tests with the real voice in a browser. A separate speech recognizer agreed within 0.03 seconds for a typical word, and 0.2 at worst, on a 43-word passage. Needs Safari 17.2, Chrome 105, Firefox 140 or newer |
| Voices your device already has | Browser tests with a stand-in, and by hand with a Spanish voice on a Mac. Not tried on phones |
| Reading scanned PDFs, in English | Tests with made-up scans, and four pages of real ones from 1860 to 1915. Mostly right, with some wrong words. Handwriting is not supported |
| Listening to TLK.ai Books without a stop between sentences | Browser tests with a slow and failing server, in Chromium on a computer. Not tried on many real phones with the screen locked |
| Saving books in a browser and playing them offline | Browser tests with the real voice and the network switched off, in Chromium on a computer. Not tried on many real phones |
| A PDF's printed pages beside the text | Browser tests |
| Up next, and saving notes, text and sentence times | Browser tests |
| Searching the text of every book | Automatic and browser tests |
| Speech for any text through the API | Automatic tests, for six sound formats |
| Noticing a stranger on the hosted service: a list of recent sign-ins, and an email when a new browser signs in | Automatic and browser tests |
| Passkeys on the hosted service | Automatic tests with made-up attacks, and a simulated device in a browser. Not tried with many real phones and keys |
| Your own online voice on the hosted service | Automatic tests with a stand-in service |
| Questions about a book | Automatic and browser tests with a stand-in service, and by hand with one real model and all of *Frankenstein*. Most answers were right. One misread its passage |
| Audiobook export | All of *Alice’s Adventures in Wonderland*: 2 hours 13 minutes, with 12 chapter marks and no long silences |
| Nothing skipped or repeated | Five minutes written down by a separate program and compared |
| The Mac app | Tested on Apple silicon, unsigned |
| The Windows and Linux apps | Built and used by an automatic test: open, listen, quit and resume. Not tried by a person |
| Following RSS and Atom feeds, and OPDS book catalogs | Automatic tests, in a browser, and by hand with real feeds and Project Gutenberg’s catalog. Not tried with a real Calibre server |
| Sync between the app and an Audre server you run | Automatic tests, in browsers and with two libraries |
| MCP server on your computer | Automatic tests, and one session with Claude Code |
| Assistants connected to a hosted account, with a key or by signing in | Automatic and browser tests, and by hand with Claude Code and the official MCP client. Not tried on the Claude or ChatGPT websites |
| Very long books | A browser test with a book of three million characters: it opens, jumps and is searched in under four seconds |
| Text that runs from right to left | Browser tests with Arabic and Hebrew. Audre’s own voices do not speak them |
| Docker | Built, started and made to speak on x64 and ARM for every change |
| Accessibility | Automatic WCAG 2.2 AA checks, light and dark, wide and narrow |

## Works, but not proven

- **Hearing a whole book.** One has been made, but nobody has listened to it from start to finish.
- **Voice quality.** So far it has been checked by machines, not by a panel of listeners.
- **Screen readers.** Nobody has tested Audre with VoiceOver or NVDA yet.
- **Docker on a Raspberry Pi.** It runs on ARM servers, but nobody has tried a small computer.

- **TLK.ai Books.** It opened on December 30, 2026, on one small server. It has been tested by programs and by its makers, not yet by many people at once. Nobody outside the project has reviewed its security.

## Not built

- Ready-made downloads for Windows and Linux. The apps build and pass their tests
- A signed Mac download
- Phone apps for the App Store and Google Play
- Other languages in Audre’s own voices. Your device’s voices may speak them
- A large library of free books, and recordings of them. [What there is now](/books)

## If a service is down

The free app runs on your computer, so no service of ours can stop it. TLK.ai Books runs on our server, and the top of this page says whether it answers now. We do not keep a public record of past outages yet. Downloading the voice depends on Hugging Face, which has [its own status page](https://status.huggingface.co).
