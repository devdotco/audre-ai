# Next steps

## Owner decisions

1. **Listen first.** Run `pnpm start` and hear a chapter. No person has judged the voice yet.
2. Confirm the copyright owner and AGPL-3.0-only with counsel.
3. Create the public repository. The app's source link points to `github.com/devdotco/audre-ai`, **which does not exist yet**.
4. Signing certificates for Apple and Windows.
5. Whether iOS matters enough to replace eSpeak NG. See `docs/LICENSE-AUDIT.md`.

## To finish Phase 1

1. Push to GitHub so CI runs Docker, Windows and Linux: `git push`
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
