# Working on Audre

Audre.ai - Free AI Audio Reader. TypeScript run directly by Node 24. No build step except for the interface.

```sh
corepack pnpm install
corepack pnpm check                  # lint, types, tests, build, licenses
corepack pnpm test:e2e               # real voice in a real browser, offline on macOS
corepack pnpm test:hosted            # the hosted service, with PostgreSQL
AUDRE_PAYLOAD_TENANT= corepack pnpm build:site && corepack pnpm test:site   # the website, without the live articles
corepack pnpm start                  # http://localhost:4747
corepack pnpm audre bench
```

- `test:e2e` needs a voice model in `.data/fresh/models/kokoro-v1.0`, or set `AUDRE_MODEL_DIR`. Set `AUDRE_CHROMIUM` to use a browser that is already installed.
- Hosted tests start their own temporary PostgreSQL. They are skipped if its programs are missing, unless `AUDRE_REQUIRE_POSTGRES=1`.
- Set `AUDRE_DATA_DIR` when experimenting, or you will use the real library.

## Rules

- Keep the promises in `docs/PRODUCT.md`.
- Raise `PIPELINE` when the same words would sound different. Otherwise old audio is reused. The spoken text is part of the cache key, so a new rule in `normalize.ts` only remakes the sentences it changes. Raising `NORMALIZER_VERSION` throws away everyone's audio
- Raise `READER_VERSION` when files are read better than before. People are then offered to have their older books read again
- Add database changes to the end of `MIGRATIONS`. Never edit an earlier one.
- In `apps/cloud`, reach private tables only through `db.as(account, …)`. New private tables need the same row level security.
- Keep `ORT_DISABLE_TELEMETRY` set in `packages/kokoro/src/index.ts`. The voice engine reports to Microsoft without it.
- Never log book text. Never ship `ffmpeg-static`.
- Write interface text for readers, not developers.
- Do not say something works unless it was run. Record it in `docs/ACCEPTANCE.md`.

## Progress

- 2026-12-28: Phase 0 done. Phase 1 works on macOS. See `NEXT-STEPS.md`.
- 2026-12-28: Website built, not published. Billing written, never connected to Stripe.
- 2026-12-28: Phase 2 hosted service built, never deployed.
- 2026-12-28: Articles come from Payload tenant 65. Sync, email, sign-up and plans built. Still no real Stripe, mail service or server.
- 2026-12-28: Prices approved, and both plans created in live Stripe. Checkout is closed.
- 2026-12-28: Feeds, folders, admin page, word marking and scanned pages built. What is left needs the owner: see `NEXT-STEPS.md`.
- 2026-12-29: Hosted service live by invitation at app.audre.ai. Added offline listening, hosted scans, printed pages, Up next, search in every book, speech for any text and signed messages.
- 2026-12-29: Passkeys and voices with a person's own key live on the hosted service. A book already in the library can be read again.
- 2026-12-29: Voices of the device, backups with a second place, questions about a book, and daily totals.
- 2026-12-29: Two security reviews by AI agents, their findings fixed and tested, and a pack for the outside reviewer in `docs/SECURITY-REVIEW.md`.
- 2026-12-29: `main` is protected: work on a branch, open a pull request, merge when all ten checks pass. Files are opened by the `reader` container. Assistants can read a hosted library.
- 2026-12-29: Assistants can ask to be let in on `/oauth/authorize` (`apps/cloud/src/connections.ts`). Live. Not tried on the Claude or ChatGPT websites.
- 2026-12-29: Account activity and new-browser emails (`apps/cloud/src/safety.ts`), leaked-password check, right-to-left text, small MP3 while playing, capacity plan in `docs/COST-MODEL.md`. CI also lints, scans the history for keys, and runs Docker on ARM.
- 2026-12-29: Restored backups open in the `reader` too, old speech goes sooner on a full disk, the desktop uses Electron's asynchronous key store, and `docs/RUNBOOK.md` lists every setting. A test fails when one is missing.
- 2026-12-29: `block` and `unblock` for one book after a copyright complaint. The database's own rules hide a blocked book. Its files do not know, so call `store.get` before reading any. Migration 15.
- 2026-12-30: The importer of the free library (`packages/catalog`). Only a person approves a book: never set `approved` yourself, not even for a test book.
- 2026-12-30: The free library's pages (`/books`), built only with `AUDRE_LIBRARY=1`. Without it the site shows none. Test the site both ways.
- 2026-12-30: The library, sign-up and paid plans are public. Real people may pay, so test buying only against the stand-in. Search engines may list the site since the same day (`AUDRE_SITE_LIVE=1`), but not book chapters, the demo or app.audre.ai.
- 2027-01-02: The website is part of TLK.ai, at tlk.ai/books, in its colors. The public audre.ai is built with `AUDRE_MOVED_TO=https://tlk.ai/books` and only sends people there. TLK.ai (a private repository) has its own page components, and takes `src/content`, `public`, the demo and the library from a commit of this repository, so new words show there only after that commit is raised. app.audre.ai stays where it is.
- 2026-12-30: The library's OPDS catalog (`/books/opds.xml`) and adding a free book to a hosted library. The local app must not contact audre.ai by itself, so only the hosted one lists our books.
- 2027-01-02: app.audre.ai runs with `AUDRE_PART_OF=tlk`: the reader is TLK.ai Books there, with TLK.ai's header, typeface, icons and emails (`apps/web/src/brand.ts`, `suite.tsx`, `suite.css`, `apps/cloud/src/part-of.ts`). Everywhere else it stays Audre. Write new interface text with `NAME`, not the name itself. The address has not moved: a new one would end every passkey.
