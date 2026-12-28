# Next steps

## Owner decisions

1. **Listen first.** Run `pnpm start` and hear a chapter, in Heart and in Audre. No person has judged the voice yet.
2. Confirm AGPL-3.0-only with counsel. Nead, LLC holds copyright in Audre's own code. Users' content is settled: Audre claims no rights in it.
3. Make `github.com/devdotco/audre-ai` public when ready. It is private, so the app's source link does not work for others yet.
4. Signing certificates for Apple and Windows.
5. Whether iOS matters enough to replace eSpeak NG. See `docs/LICENSE-AUDIT.md`.

6. **Read the legal pages with counsel:** `/privacy`, `/terms` and `/copyright` in `apps/marketing/src/content/pages`.
7. **A contact address.** Set `email` in `apps/marketing/src/site.ts`. The contact page says there is none until then.
8. **Prices.** $7.99 and $14.99 in `apps/billing/src/plans.ts` are ideas. Live prices cannot be created until `approved` is true.

## To launch the website

1. Make the repository public and set `sourcePublic` in `apps/marketing/src/site.ts`
2. Do owner decisions 6 and 7
3. Check the competitor figures again. They were read on 2026-12-28
4. Build with `AUDRE_SITE_LIVE=1`. Any other build tells search engines to stay away
5. Point audre.ai, now a parked page at GoDaddy, to the server

## To finish Phase 1

1. Keep CI passing on Docker, Windows and Linux
2. Listen to a whole book. One is made, but nobody has heard it
3. Test with VoiceOver and NVDA
4. Move the desktop app to Electron's newer asynchronous key store calls. The ones it uses work, but are marked for removal

## Phase 2: hosted reader

Built and tested locally. See `docs/HOSTED.md`. Before anyone is invited:

1. Choose a server and an address, run `audre bench` there, and put the result in `docs/COST-MODEL.md`
2. A private R2 or S3 bucket, tried for real
3. A Stripe test key, then an outside look at billing. See `docs/BILLING.md`
4. A security review by someone else
5. Privacy and terms pages that cover stored books, and how long backups are kept

## Phase 3: mobile

Settle the eSpeak NG question first. Then benchmark ONNX Runtime on real phones.

## Phase 4: site and API

The site is built, and has a private preview at audre.dev.co. The API description, MCP server and client library are done. Publishing the client on npm needs the owner's approval. Still to do: a small cleared catalog. Articles are files in the repository. Move them to Payload if people who do not use Git need to edit them.

## Later

OCR, more languages, RSS, OPDS, word-level highlighting, folders.
