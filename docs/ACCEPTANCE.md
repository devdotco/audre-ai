# Acceptance

Results from 2026-12-28 on an Apple M4 with macOS 27.2.

## Phase 0: passed

| Gate | Evidence |
|---|---|
| Documented model and version | Pinned revision and hashes in `packages/kokoro/src/models.ts` |
| Real audio from cleared text | Public-domain passages, transcribed at 98.8% or better with two voices |
| No cloud call | Tests run with network access blocked |
| Measured | [COST-MODEL.md](COST-MODEL.md) |

## Phase 1: mostly passed

| Gate | State |
|---|---|
| No account or paid key | Passed |
| Offline after the voice download | Passed. The server ran with outbound network denied by the system |
| Restart and resume | Passed, in the browser and the packaged app |
| Export | Passed: M4B with correct chapters, −19.1 LUFS, peak −1.8 dBFS |
| Nothing skipped or repeated | Passed for the 5 minutes transcribed. Differences were spellings and homophones |
| Complete book | Made in full: *Alice*, 1,514 sentences, 2 h 13 min, 12 chapters, −19.0 LUFS, peak −1.6 dBFS, no silence of 2 s or more. **Nobody has listened to it,** and only parts of earlier exports were transcribed |
| Accessibility | Automated WCAG 2.2 AA checks pass in light and dark, wide and narrow. **No screen reader test by a person** |
| Desktop app | Passed for the unsigned Apple silicon build, including quitting while speaking. One earlier run timed out. A quit bug was fixed, and it has not recurred in 3 runs |
| Docker | Passed in CI on x64 and arm64: builds, starts healthy, asks for the password, downloads the voice and makes speech |
| Very long books | A book of 3.2 million characters, 56,190 sentences: added in 0.6 s, opened in 0.14 s, searched in 0.05 s on an M4. One chapter of 1.5 million characters opened in 0.3 s |
| Right to left | Arabic and Hebrew paragraphs run their own way in a browser, also inside an English book. **Nobody who reads them has looked** |
| Windows and Linux | Unit tests pass in CI, and browser tests pass on Linux. CI builds the x64 desktop app on both and uses it: open, play, resume, quit while speaking. **No person has used either** |
| Clean install | On 2026-12-30, from an empty home folder on this Mac with Node 26, following the instructions word for word. They failed at `corepack enable`, which newer Node versions leave out, and were rewritten. The new ones worked: 18 s to install, 1 s to build, and the first sentence was heard 63 s after starting, 62 of them for the voice to arrive. CI repeats this on Linux and Windows, without the voice. **Nobody else has tried it on their own computer** |
| Voice quality | **No person has listened.** All checks so far were by machine |

## Website

| Gate | State |
|---|---|
| Accessibility | Automated WCAG 2.2 AA checks pass on every page: light and dark at 1280 px, light at 360 px. No screen reader test |
| Links, titles, addresses | Every internal link and anchor resolves. Titles and descriptions are unique |
| No tracking | Tests fail if a page asks for anything from another site |
| Sample player | Plays, follows sentences, changes voice in place |
| Working reader | The app's own interface with recorded audio. Plays, moves on, changes voice, keeps notes, searches. Leaves nothing in the browser |
| Live server | Password, blocked indexing and HTTPS redirect checked on the preview server. Speed was measured on 2026-12-30 with `node tests/speed.mjs`, a simulated mid-range phone on slow 4G, three loads each: the main content of the home, pricing, library and book pages came after 1.2 s, and nothing jumped. An article took 3.9 s because of its picture, and 2.2 s with smaller copies, measured on this Mac. **No real phone, and no figures from real visitors** |

## Billing: plans created in live Stripe, no payment ever made

22 tests run the real Stripe library against a local stand-in. On 2026-12-28 `setup` created the two plans in the live account, and they were read back with the right prices. The customer portal was created on 2026-12-29, and billing runs on the server with the live key. **No checkout, payment, failed payment or cancellation has run against real Stripe.**

## Developer tools

| Gate | State |
|---|---|
| Feeds and catalogs | RSS, Atom, OPDS 1 and 2 in tests and a browser. By hand: eight real feeds and a Project Gutenberg book. **No real Calibre server** |
| Folders | App, hosted service, sync, backups, and libraries from before folders |
| Word marking | Real voice in a real browser. Compared with Whisper on 43 words: median 0.025 s apart, 0.2 s at most. The sound is identical with and without it. Tried with both model sizes, on one voice |
| Voices of the device | A stand-in for the browser's speech in tests. By hand on this Mac: a real Spanish voice read four sentences to the end with every word marked. **No phone has been tried,** and nobody who speaks another language has judged one |
| Footnotes | EPUB and Word files say what is a footnote. In a PDF it is worked out from the type size, the place on the page and the numbering. In 11 papers from arXiv, 89 were found, checked by reading them, and nothing else was taken for one. At least one footnote was missed, and is read as before. **Only on papers, and not on scans** |
| Source numbers after a full stop | "It works.[1] Then" was cut inside the brackets, so the number was read aloud even with citations off. Found on 2026-12-30 by the footnote test and fixed. Books added before keep the old cut until their file is read again |
| Offering to read older books again | Both servers: a book from before is marked, and is not after it was read again, also when nothing changed. In a browser with made-up marks: offered, done, and turned down for good. Backups carry the mark. Migration 16 |
| Formulas, charts and tables in a PDF | In 11 papers from arXiv, formulas and chart labels used to be read out as scraps such as "t t 1": 2,422 pieces, up to 17% of a paper. Now about 190 are left, and raised numbers are powers ("10⁶" was "106"). A search of what is skipped for the little words of sentences found only formulas, charts, tables and contents pages. A few lose a "where" or "note that" stuck between symbols. In four ordinary books, only loose years and specks. A sentence broken by a tall formula can still lose a symbol. **Turned off for scans** |
| Lists of references | Found whole in five real papers from arXiv, 11 to 18% of each, and what follows was still read. Only in English, and only under headings such as References, Bibliography or Works cited. **Not tried on a real book** |
| Scanned pages | Made-up scans word for word, one page each of four real books from the Internet Archive, and one 29-page book in 62 s on an M4. **No error rate has been measured** |
| Numbers and short forms in English | On 2026-12-30 the speech of 23 books and 11 papers was compared before and after: 98,500 sentences, 1292 changed, and the wrong changes found were fixed. Eight sentences were spoken by the real voice and written down by Whisper: before, "Chapter Roman 4", "7-0-0 PM", "P0.05"; after, as printed. Still said oddly: CO₂ in names of files, scores and some formulas |
| Tables | Empty, wide and tall cells keep their columns, and dialogue set as a table is read as text: tests, and by hand with *Three Men in a Boat*, *Walden* and *The Great Gatsby*. Wikipedia's list of Scottish lighthouses lost its table before, and has it now. A Word file made by LibreOffice kept its columns |
| Tables in a PDF | On 2026-12-31, 240 made-up tables were turned into PDFs by LibreOffice and compared cell by cell. The 60 used while writing it: 2,041 of 2,066 cells right, 2 wrong. The other 180, wider and with cells on two lines, some of which also guided it: 10,903 of 12,516 right (87%), 76 wrong (0.6%), the rest left as text, with 6 tables not found. Names of columns: 1,059 of 1,223 exact. In the 28 public files, 134 tables in 14 files, no letter lost in any, and no running text taken for a table that we saw. None are found in the laws, the court opinion or the forms. Known faults: two tables side by side can become one, some names of columns stay outside as text, group headings can be a row off, and tables whose cells hold sentences stay text. **Turned off for scans** |
| The words of charts and diagrams in a PDF | On 2026-12-31, 252 charts, pies and diagrams were drawn by a browser into 7 PDFs of one and two columns, with shaded boxes of text among them. In the 4 files not used while writing it, 9 of 2,381 words of the pictures were still read aloud, and none of 12,347 words of text were lost. In the first 3, which guided it, 789 of 1,859 were read aloud before and 19 after. In 12 of the 28 public files about 2,600 fewer such words are read, paragraphs that begin in the middle of a sentence fell from 98 to 55 in the GAO report, and no letter was lost. Every skipped piece of five words or more was looked at: all belong to pictures. A file takes about 0.07 seconds longer. Not found: pictures without a title such as "Figure 2" or "Chart 4", and words that are part of a photo. **Turned off for scans** |
| Books as they are found | On 2026-12-31 the old and new reading of 69 real files were compared: our 23 free books, 20 EPUB samples of the IDPF, and 15 web pages and 11 text files from GITenberg. The number of words spoken stayed within three, except where printed page numbers and ruby text are now left out, list numbers are now said, and the cells of matrices are no longer run together. In four papers from arXiv, 54 words such as "fine-tuning" got back the hyphen that the end of a line had cost them. *Around the World in Eighty Days* went from 2 parts to 39, *Huckleberry Finn* from 3 to 45, the *Sonnets* as text from 1 to 155. Still wrong: matrices in *A First Course in Linear Algebra* are hard to follow, a book made only of pictures (*Sous le vent*) cannot be opened, and Dante as a web page has no chapters |
| Columns and headers in PDFs | On 2026-12-31, 12 papers from arXiv and 8 public reports were compared before and after. Paragraphs that begin with a small letter, a sign that a sentence was cut: IRS Publication 501 (three columns) 1,240 to 176, some of them in the index; the Federal Reserve's household survey 415 to 140; the Dietary Guidelines 247 to 125; *Warhol v. Goldsmith*, whose headers sit far inside the page, 299 headers and page numbers now left out. In the papers no words were lost, apart from halves of divided words that are now joined. Still wrong: the labels of charts |
| Tables side by side in PDFs | On 2026-12-31, 160 made-up pages with two or three tables beside each other, printed by Chromium and compared cell by cell. The 80 used while writing it: 1,661 of 4,412 cells right before, 4,049 after, and 460 wrong before, 17 after. The other 80, first scored when it was nearly done: 1,297 of 4,437 before, 3,744 after (84%), and 361 wrong before, 2 after. Of 28 known files only the Fed's survey changed, where all five pairs are now right. Of eight papers not seen before, three changed: six small tables on one page came apart as they should, though only some of them as tables. No word was lost. **Two tables need two titles** |
| Fast listening on a small server | On 2026-12-31 the voice was timed on the hosted server (two shared cores): 1.6 seconds of sound a second, whatever the settings. Two sentences at once were slower (0.6 to 0.8), and the full-size model was no faster (1.5). So at 2× the sound ran dry. A simulation of half an hour with sentences of 1.5 to 21 s: 111 stops and 374 s of silence before, 1 stop and 6 s after, all at the start, at the same average speed. In a browser, with answers made at 1.5 times: no stop in 12 s, and back to 2× once all was there. A voice that itself speaks faster was tried and turned down: of 264 words of *Walden* heard at 2×, Whisper got 5 to 9% wrong when played faster, as now, and 26 to 40% when Kokoro spoke at double speed (five voices, `scripts/qa/fast.ts`). **Not yet confirmed on a phone** |
| Notes in the margin beside tables, and names on two lines, in PDFs | On 2026-12-31, 24 made-up PDFs of 24 pages each, with text, tables and notes at one side, printed by Chromium. The 12 used while writing it: notes that came whole 393 to 464 of 480, notes inside a table 27 to 0, right cells 7,675 to 8,326 of 8,612. The other 12, scored when it was done and again after one small fix that a test asked for: 436 to 490 of 500, 11 to 0, and 6,857 to 7,509 of 8,966, with 13 cells wrong before and 5 after. Most of what is missing are tables with no title, left as text as before. On 240 made-up pages of tables side by side, tables found went from 464 to 506 of 513, and right cells from 11,875 to 13,175 of 13,346. Of 28 known files four changed: Public Laws 117-169 and 107-204, where 73 more side notes stand apart from the text, a table of the Dietary Guidelines, now right, and one diagram's words in another order. No word was lost. In four laws fetched afterwards, only broken words that are whole again differ. Of eight papers, one table more. 56 forms are read exactly as before. **Two notes close under each other can become one** |
| Lists in three parts or more without lines, in PDFs | On 2026-12-31, 30 made-up PDFs of up to 20 pages each, with lists of three to five parts and pages of text in columns, printed by Chromium. On the 20 used while writing it, cells whose words stay together went from 4,955 to 5,989 of 5,994, rows read in order from 831 to 1,603 of 1,612, and paragraphs of text from 1,476 to 1,495 of 1,503. The other 10 were made and scored when it was done: 2,599 to 3,081 of 3,081, 441 to 842 of 844, and 686 to 698 of 699. Of 28 known files, 3 changed (GAO, IRS Publication 17, NIST), for the better, and no word was lost. 20 guides that were new to it (18 from the IRS, 2 from NIST): 8 changed, each compared by eye, all for the better. The first 8 of these were also used to find wrong takes, and so were 5 of the other 12. 8 papers and 2 laws did not change. 56 forms did not change, so lists in the boxes of forms, as on page 2 of Form 4506-T, are still mixed. A list is left as it was where its parts are less than half a letter's height apart. |
| Lists without lines, and words left out of forms, in PDFs | On 2026-12-31, 56 public forms again, 53 with their author's reading order. Neighbouring words that stay together, by set: 97.0 to 97.5%, 98.0 to 98.2, 97.6 to 97.8, 97.2 to 97.9. Phrases that are torn apart: 178 before, 116 after. These forms showed what to fix, so they flatter the result. Twelve forms and three guides fetched afterwards: no word lost, 95.3% before and after, two forms better, none worse; the guides and eight papers not seen before stayed the same to the letter. Of 28 known files ten changed: the lists in W-9, a GAO report, a NIST and a CIA document now read entry by entry; pictures with words in a USDA report are mixed in another way than before, not better. Two mistakes of earlier versions found: words in boxes at the top of each copy of a form were dropped as a page header (W-2, 1099-NEC, 1065), and dots that lead to an answer made a table of questions (1120, 8606). **A list needs entries that begin at the same height on both sides** |
| Large grids on forms in PDFs | On 2026-12-31, 56 public forms, 50 from the IRS. Forms made for screen readers carry their author's reading order, so 53 were scored against it: how many pairs of neighbouring words stay together. All: 97.2% before, 97.4% after, as most of each form was right already. Where the grids are: Form 1040 95.0 to 96.1, 941 96.9 to 98.2, SF 1449 93.6 to 95.1, 944 97.0 to 97.8. The last 18 forms were fetched when the rules for grids were written, and only small fixes came after: 97.1 to 97.2, four better, three worse by 0.1 to 0.3, eleven the same. The score does not see where paragraphs begin, which changed most: lettered lines now stand by themselves. No word was lost, and pages made to be slow take at most 0.3 s. Known mistakes: columns of names in Form 9465, and answers between the lines of some questions. **Not in scans** |
| Forms in PDFs | On 2026-12-31, 24 public forms: 18 from the IRS, two from USCIS, and one each from the GSA, the VA, CMS and the federal courts. No word was lost but a title that repeats on every page of one form. The first pages of twelve were read through by Claude, not by a person: name and address boxes in order in all but Form 941, and the list of business types in SF 1449 still mixed. W-4, W-7, W-9, 1040, SF 1449, G-28 and AO 440 guided the work, the others did not. The other 25 papers, reports and books stayed the same to the letter. About 0.03 s more for a form. **Not in scans** |
| Labels and notes beside the text in PDFs | On 2026-12-31, 8 more public files were added: two laws with notes in the margin, two Tufte-style samples, Forms W-7 and W-9, the guide to Form 8949 and a GAO report. Paragraphs that begin with a small letter: Public Law 117-169 313 to 99, Public Law 107-204 24 to 6, the guide to Form 8949 31 to 1, the GAO report 166 to 98, IRS Publication 501 176 to 135, Form W-4 50 to 34. None of the 28 files got more of them, and no letter was lost in any. The steps of Form W-4 were read by eye and are whole. Still wrong: the boxes for a name and address at the top of a form, and margin notes next to a table. The app calls a margin note a footnote |
| Web articles | On 2026-12-31, 17 public pages were compared before and after. One with its `html` and `body` tags left out (danluu.com) could not be opened before. A footnote in the Python documentation and the numbers of footnotes on paulgraham.com are kept. No page got worse |
| Numbers in Word files | On 2026-12-31, 34 public files, 28 of them contracts from Common Paper, Bonterms and OpenAgreements, were also turned into text by LibreOffice. Every number LibreOffice gave a paragraph outside a table is the same here. Bullets are left out on purpose. Numbers in Chinese, Hebrew, Arabic and other scripts are left out. **Not compared with Word itself** |
| The list of parts (SBOM) | On 2026-12-30 the one CI made for `main` had every package in our license list, except the picture library, which is listed for Linux because CI runs there |
| API description | A test fails if an address is missing from it, or listed but not served |
| Client library | Tested against the real server |
| Speech for any text | Six formats in tests, on both servers. Hosted: sent as it is made, counted, given back after a fault, stopped when the listener leaves, and nothing kept. On 2026-12-29 OpenAI's own Node.js library got an MP3 from app.audre.ai: the first sound after 1.8 s, and 15 s of speech in 12 s |
| Messages to a person's own server | Signature checked, repeated after a refusal with the same number, closed to other accounts and to private addresses. From app.audre.ai, a message reached a public address and a private one was refused |
| Settings | Until 2026-12-30, changing one setting put every other one back: the voice, pronunciations, followed feeds and Up next. Found by a browser test that changed two. Fixed on both servers, with tests that change several, one after another and at once |
| Search in every book | Both servers and a browser. Hosted stops after 8 seconds and says there may be more |
| MCP server | Unit tests, a test as a separate program, and one session with Claude Code in read-only mode |
| Keys in the system keychain | Passed in the packaged Mac app: encrypted on disk, and still working after a restart. The desktop test now checks this on every system, and says when one has no key store |

## Phase 2, hosted reader: open at app.audre.ai since 2026-12-30

| Gate | State |
|---|---|
| Real hosted Kokoro | Passed on this Mac: join, import, listen, export and delete in a browser, with separate web, worker and PostgreSQL processes |
| Listening over the internet as one sound | Chromium, with MP3 tones of 0.8 to 2 seconds from a stand-in server, 20 runs: one file from beginning to end, no stop between sentences, two 503 answers and a slow one bridged with silence, then pausing, jumping, speed and the end of a chapter. A broken sound and a server without MP3 fall back to one sentence at a time. **Made because listening on a phone stopped after about a minute. A locked phone was not reproduced here, and neither Android nor an iPhone has been tried** |
| Listening offline | Real voice in Chromium with the network off: opens, plays, sends the place back, and is removed at sign-out. **Not tried on a real phone** |
| Installing on a home screen, and the Share menu | The manifest, icons and the address it opens are tested. **Not installed on a real phone** |
| Scanned pages | Made-up scans, with the monthly limit and other accounts refused. Two pages took 4.7 s on the live server |
| Printed PDF pages | Drawn in a browser and checked for ink, not compared by eye with many real files |
| Up next, notes and text as files | Real browser |
| Accounts kept apart | Passed: every address tried from another account, and queries without a filter |
| Noticing someone else | Tests and a browser: a sign-in from an unknown browser is announced by email once, 90 days of changes are listed, leaked passwords are refused. On app.audre.ai on 2026-12-29, a leaked password was refused by the real list, and joining was listed. **No such email has been sent from the live server yet** |
| Packed speech | 25 real files, 3 minutes: every byte came back, in 57% of the space. On an Apple M4, 1.6 ms to pack a second of speech and 0.8 ms to open it. Speech stored before still plays, and a damaged file is made again and not counted twice |
| Mobile data | The hosted reader plays MP3 of about 21 MB an hour, where it was WAV of 173. MP3 begins 46 ms late, measured in Chromium, so word times are moved to match. On app.audre.ai, 3 s of speech took 18 KB, where WAV took 145 KB. **Safari not measured** |
| No double counting | Passed for usage. **No money has been involved.** Plans have only met a stand-in for Stripe |
| Deletion | Passed: rows and files of a deleted book and account are gone, another account's stay |
| Backups | On the live server on 2026-12-29: database, payment records and book files copied, restored into a separate database, and compared by checksum. A file cut short on purpose was caught, and an alert and its all-clear were emailed. A second, encrypted copy goes to another machine each night. It was fetched back and restored the same day, and the server was refused when it tried to delete it |
| Recovery | Passed: a worker stopped in mid-book, a lost worker, repeated failure |
| Sent to the cloud only knowingly | Passed: asked when joining, and shown when adding |
| Signed access to files | Signed links tested against a stand-in for S3. **No real R2 or S3 was used** |
| Accessibility | Automated WCAG 2.2 AA checks pass on the sign-in and account screens |
| Passkeys | A device written for the tests: another site, an old answer, a copied key, no fingerprint, another account and a locked one are all refused. Chromium's simulated device in a browser. **No real phone or security key yet** |
| Voices with a person's own key | A stand-in service: the key is sealed and never returned, the limit holds, failures are not repeated, a slow one does not delay others. **No real paid service has been tried** |
| Questions about a book | Stand-in service: consent, a sealed key, the monthly limit, another account's book, invented passage numbers, orders hidden in a book, and nothing sent from past the reader's place. Then six questions about all of *Frankenstein* (3,672 sentences) with Claude Haiku on 2026-12-29: five sound answers with fitting passages, or an honest "not in the passages", a planted order ignored, and a Spanish question answered. **One of the answers misread a passage.** Not tried with Ollama or a paid key |
| Daily totals | PostgreSQL: right numbers, and no account, book or address in them |
| Two-step sign-in | Passed: RFC 6238 examples, reuse, recovery codes and reset. The QR code was read by a decoder, **not by a phone** |
| Docker | Passed in CI on x64: all three containers, joining, speech, an M4B and deletion |
| Cost | Real-time factor through the whole service: 0.17 on an M4, 0.34 on a shared GitHub runner. The engine alone: 0.55 to 0.68 on the CX23 meant to run it, enough for one listener at a time. See [COST-MODEL.md](COST-MODEL.md) |
| Sync with the local app | Passed: two app libraries and an account disagreeing, notes deleted, books deleted, keys ended, and a check that nothing about unshared books is sent. Also in real browsers. **Only on one computer,** so two clocks have not been tried |
| Email, open sign-up, password resets, address changes | Passed with the real mail library and a small local mail server. On 2026-12-29 a password link sent through SendGrid arrived and worked |
| Security reviews by AI agents, 2026-12-29 | Two reviews, of the hosted service and of the apps. Every problem they found in the code was fixed and has a test. Hostile files were run again: a small PDF that unpacks to 3 GB is stopped at about 1.5 GB, and a Word file that claims 6 GB uses 64 MB. The fixes went live the same day: a temporary account read, listened, searched, scanned two pages and was deleted, and a backup was restored. What stays open is under *Known gaps* in [THREAT-MODEL.md](THREAT-MODEL.md). **No outside person has reviewed it** |
| An assistant connected to an account | Another account's books, every other address, changes, full keys and ended keys are all refused. On 2026-12-29 Claude Code answered a question from a book on app.audre.ai with such a key, and the key opened nothing else there |
| An assistant that asks to be let in | Wrong return addresses, no PKCE, copied codes and passes, liars about who they are, other websites, a new password and a locked account are all refused. In a real browser: signed out, sign in, cancel, allow, end it. On app.audre.ai on 2026-12-29, the official MCP client library connected, read a book and renewed its pass, both with Claude Code's own identity document and by registering. The documents of the Claude and ChatGPT websites pass our checks. **Nobody has tried it on the Claude or ChatGPT websites** |
| Files from strangers | Opened in a container without a network, keys or stored files. CI looks inside it. A reader that lies about its answer is refused. Restored backups go the same way: tests cover several parts, a damaged file, and a book claiming a `javascript:` source. On app.audre.ai on 2026-12-29, two books were backed up, deleted and restored with their places, tags and notes, and two damaged files were refused |
| Blocking a book after a complaint | Tests over every way to reach a book, adding it again, restoring and deleting the account, and in a real browser with the email. **No complaint has ever come in, and no lawyer has checked the steps** |
| A disk filling up | Tests with a pretend disk: speech is kept 30, 7 or 1 days. **Has not happened on the live server** |
| Admin page | Passed, on PostgreSQL and in a real browser: refused without two-step sign-in, for access keys and for everyone else. Inviting, limits, locking and the list of actions |
| Buying, managing and losing a plan | Passed in a real browser with the real billing service and Stripe library: sign up, buy, a failed payment, cancel, and a message for each. **Stripe's side was a stand-in** |

## Free books

Eight entries. Each was fetched from Project Gutenberg through the app on 2026-12-28 and opened at its first chapter. Rules and evidence are in [CATALOG.md](CATALOG.md). **No lawyer has reviewed the list.**

## The free library on the website

Built with `AUDRE_LIBRARY=1`, and public since 2026-12-30. **No lawyer has reviewed it.**

| What | Result |
|---|---|
| Rights rules | Tests with books that must be refused, and with chapters and drawings that carry programs |
| Search, filters, reading, download, copying the address | Passed in a real browser |
| Accessibility | WCAG 2.2 AA on every book's page and a few chapters in every test run, light, dark and narrow. On 2026-12-30 all 462 chapters passed at phone width |
| The downloads | On 2026-12-30 all 23 were fetched from the built site by Audre's own importer and opened, and again from audre.ai once it was open: 23 of 23 |
| The OPDS catalog | Read back by Audre's own reader in tests, with every file it names. The hosted app opens it and adds a book in a browser test, with a stand-in for our website. The parser of Thorium Reader (`r2-opds-js`) read all 23 books from the live address, with title, author, language and file. **No other reading app has been tried by hand** |
| A copyright complaint | `remove` takes a book, its cover and its pages out of the next build. A complaint also needs a deploy |

## Phases 3 and 5: not started
