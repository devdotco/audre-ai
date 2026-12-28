# Next steps

## Owner decisions

1. **Listen first.** Run `pnpm start` and hear a chapter. No person has judged the voice yet.
2. Name the legal holder of copyright in Audre's own code, and confirm AGPL-3.0-only with counsel. Users' content is settled: Audre claims no rights in it.
3. Make `github.com/devdotco/audre-ai` public when ready. It is private, so the app's source link does not work for others yet.
4. Signing certificates for Apple and Windows.
5. Whether iOS matters enough to replace eSpeak NG. See `docs/LICENSE-AUDIT.md`.

## To finish Phase 1

1. Keep CI passing on Docker, Windows and Linux
2. Narrate a whole book: `pnpm audre export <id> --format m4b`
3. Test with VoiceOver and NVDA
4. Store API keys in the system keychain on desktop
5. Split sentences of more than about 300 characters for faster starts. The longest in *Alice* is 919

## Phase 2: hosted reader

Run `audre bench` on a Hetzner CPU server before choosing between hosting Kokoro and buying it. Then: PostgreSQL storage with tenant tests, durable jobs, private R2, accounts, a character ledger with idempotency, and Stripe in test mode.

## Phase 3: mobile

Settle the eSpeak NG question first. Then benchmark ONNX Runtime on real phones.

## Phase 4: site and API

Next.js site at audre.ai, OpenAPI, an MCP server and a small cleared catalog. Prices need confirming, and competitor pages need sources.

## Later

OCR, more languages, RSS, OPDS, word-level highlighting, folders.
