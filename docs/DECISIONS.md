# Decisions

All dated 2026-12-28.

| Decision | Why |
|---|---|
| Tagline "Audre.ai - Free AI Audio Reader" | The owner's instruction. It replaces the earlier line. |
| Quantized Kokoro by default, 4 threads | Real-time factor 0.107, against 0.215 for full precision, with less memory. Six threads were no faster. Word accuracy when transcribed was equal within the test's noise. |
| Users keep their rights in content and audio, and Audre claims none | The owner's instruction, to stay out of copyright disputes. It covers content, not Audre's own code. |
| No CoreML | Same speed as the CPU on an M4, with 2 GB of memory and a 4.5 s load. |
| ONNX Runtime in Node, no Python | One runtime for the app, server, command line and desktop. |
| English only | The npm `phonemizer` build has English data only. Other languages would sound wrong. |
| Condensed phoneme symbols, punctuation restored | Kokoro was trained on them, and eSpeak drops punctuation, which carries phrasing. |
| Electron, not Tauri | The engine and database run in Node. Tauri would have to ship a separate Node program as well. The cost is a 375 MB app. |
| React and Vite for the reader, not Next.js | It is a private, local app with nothing to render for search engines. Next.js is still the plan for the public site. |
| `node:sqlite` | Built in, so there is no native module to compile. |
| WAV in the cache | Lossless input for exports. The size is capped, 4 GB by default. The hosted service packs it without loss, in our own code (`packages/tts-contract/src/pack.ts`), because starting FFmpeg for each sentence would make people wait. A version of Audre from before 2026-12-30 cannot read packed speech, so going back to one means deleting stored speech, which is then made again. |
| FFmpeg found, never bundled | See LICENSE-AUDIT. |
| One audio element, no Web Audio | Keeps playing in the background and keeps pitch at other speeds. |
| Remote providers count characters before sending | A crash can overcount, but can never overspend. |

## Billing is separate, and asks Stripe instead of waiting (2026-12-28)

The Nead, LLC Stripe account is shared with other products and has no free webhook slot. The billing service reads recent events every minute, so it needs none. A webhook also works if a slot opens. Everything is tagged `app=audre`, and anything without the tag is ignored.

## The website makes its pages ahead of time, and reads articles from Payload (2026-12-28)

It was static files. The owner wants articles published from Payload and the content sheet, and static files would need a rebuild for each one, on a server where two builds at once cause outages. So a small server refreshes the blog and sitemap every 5 minutes. If Payload is down, the last pages stay. Articles are treated as untrusted: only listed tags survive, our styles replace theirs, and pictures pass through our own address, so visitors still contact nobody else. Articles in this repository keep working beside them.

## Audre's own voice is a blend (2026-12-28)

The owner asked for a voice called Audre. It mixes Kokoro's style data for Heart (45%), Emma (35%) and Aoede (20%), so it needs no download and copies no person. It is listed first. Heart stays the default because it has the best grade from Kokoro's makers and nobody has compared the two by ear.

## The website's reader is the real interface (2026-12-28)

A second, simpler player would drift from the app. `apps/web/demo` builds the same code and answers its requests from three public-domain passages. Run `node apps/web/demo/make.ts <model folder>` after changing the passages, the sentence rules or the voices.

## The hosted service uses PostgreSQL for everything but files (2026-12-28)

Accounts, usage and the queue share one database, so a job, its cost and its result change together, and there is no Redis to run. The database itself keeps accounts apart, so a forgotten filter returns nothing. It was by invitation only until email and abuse controls were there, and opened on 2026-12-30.

## Sync compares on the person's computer (2026-12-28)

The app fetches what the account has, and answers only about those books. The other way round would tell the service about every book in a library whose owner chose not to share it. Whole books are a separate choice.

## Very long sentences are read in parts (2026-12-28)

Above 300 characters, a sentence is divided at the pause nearest the middle. One with no pause stays whole. Books already in a library keep their old sentences, so places and notes do not move.

## Passkeys use a library, and count as two steps (2026-12-29)

Checking a passkey by hand invites quiet mistakes, so SimpleWebAuthn does it (MIT). Audre asks the device for a fingerprint, face or PIN every time, so a passkey is something a person has and something they are or know. Asking for a code as well would only teach people to avoid passkeys.

## A person's own voice service is never asked twice (2026-12-29)

Our own voice is tried again after a fault. A paid one is not, because it may have charged already. The person sees what went wrong and decides.

## Voices of the device are a choice on that device (2026-12-29)

The browser can speak with voices a phone or computer already has. They need no download, count against nothing, and cover languages ours do not. The choice stays in that browser, since the next device may lack the voice, and a missing voice is an error, not a quiet replacement. Voices that a browser marks as remote are not listed: they send the text to the browser's maker.

## A better reading replaces the old one (2026-12-29)

A PDF whose text came out scrambled stayed scrambled after the reader was fixed: the app recognized the file and opened the old copy. Adding the same file again, or "Read the file again", now replaces the text. The place and notes move to the same sentence, or to the same way through the book if the words changed. Books read from scans are left alone, because a plain reading would lose those pages.

## Questions go to a service the person brings (2026-12-29)

Audre finds the passages itself and sends only those, so a service never gets a whole long book, and a person can stop at the page they have reached. There is no index to build or store: the words are counted when someone asks. Words alone missed questions in another language, so for a long text the service is first asked, with only the question and the title, which words to look for. Questions and answers are not kept. Audre pays for no answers, so there is nothing to sell or meter.

## Totals instead of tracking (2026-12-29)

The people who run a service need to know whether it is slow or full, not what anyone does. The worker and the web server add to one row a day for each number. Nothing in that table points at an account. Books and storage are counted by asking for one account at a time, so the rule that keeps accounts apart has no exception.
