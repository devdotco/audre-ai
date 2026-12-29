# For the outside security reviewer

Audre reads people's own books and documents aloud. The hosted service, `apps/cloud`, keeps private files for many people on one server. It runs by invitation only and stays that way until someone outside the project has reviewed it. This page is what that person needs to start.

Read [THREAT-MODEL.md](THREAT-MODEL.md) next. It lists each threat, its defense, and whether a test covers it.

## What we ask for

1. Can one account read, change or delete anything that belongs to another?
2. Can a file, web address, feed or book reach the private network, the database, other people's files, or run code?
3. Can someone get into an account, or into the admin page, without what they should need?
4. Can someone use speech, storage or a paid plan without the right to it, or make someone else pay?
5. Does private text, a key or an address leak through logs, errors, caches, backups or messages to other companies?

A good result is a written report. For each problem: how serious it is, steps to repeat it, and a suggested fix. Then a second look once the fixes are in, and a short statement of scope and dates that we may publish.

## Rules

- Test your own copy, started as below. Do not attack app.audre.ai or audre.ai. They hold real accounts and sit on shared services.
- If something can only be checked on the running service, ask first. We will agree on a time, an account and what is allowed.
- Stop if you come across another person's data. Tell us, and do not keep a copy.
- Report privately, as [SECURITY.md](../SECURITY.md) says. Please leave time for a fix before publishing.
- Stripe, Cloudflare, Hetzner, SendGrid and GitHub are out of scope themselves. How we use them is in scope.

## Start a copy

You need Docker, Node 24 and about 4 GB of free memory.

```sh
git clone https://github.com/devdotco/audre-ai && cd audre-ai
export COMPOSE_FILE=infra/cloud/compose.yaml AUDRE_ORIGIN=http://localhost:4748
export POSTGRES_PASSWORD=only-for-review AUDRE_DB_PASSWORD=only-for-review-too
export AUDRE_SECRET=only-for-review-and-never-anywhere-else
docker compose up -d --build --wait
alias audre-admin='docker compose exec -T web node apps/cloud/src/main.ts'
audre-admin invite ann@example.com --hours 5 --gb 2
audre-admin invite ben@example.com --hours 5 --gb 2
```

Open each link in its own browser profile. For the admin page, turn on two-step sign-in for one account, then run `audre-admin admin ann@example.com`. The worker downloads the voice, about 107 MB, the first time.

`GET /api/v1/openapi.json` describes the main addresses. The route list in `apps/cloud/src/index.ts` is complete.

To run our own tests: `corepack enable && pnpm install --frozen-lockfile && pnpm check`. The hosted tests need PostgreSQL 16 or newer installed, and start a database of their own.

Billing needs a Stripe key, so use a sandbox of your own, or the stand-in for Stripe in the tests of `apps/billing`.

## Where trust changes

```
browser ──https──> Cloudflare ──https──> Caddy ──> web ──> PostgreSQL <── worker
                                                    │  └──> private files <──┘
                                                    └──token──> billing ──https──> Stripe
```

| Boundary | What crosses it | Where to look |
|---|---|---|
| Internet to `web` | Everything a visitor sends | `apps/cloud/src/index.ts`, `accounts.ts` |
| `web` to `worker` | Jobs, through the database | `jobs.ts`, `worker.ts` |
| A file to the parser | EPUB, PDF, DOCX, HTML, pictures and more | `packages/ingest`. Each file gets a process that may only read our own code. On the hosted service that runs in the `reader` container, without a network, keys, a database or anyone's files. The answer is checked in `wire.ts` |
| `web` and `worker` to addresses people choose | Web pages, feeds, messages, voice and AI services | `packages/ingest`, `packages/providers`, `hooks.ts`, `services.ts` |
| `web` to `billing` | An account number and a plan | `apps/billing/src/index.ts`. Only `billing` holds the Stripe key |
| A book to an AI service | Chosen passages, as quoted data | `packages/providers/src/ask.ts` |
| Server to backup machine | Encrypted copies, which it can add but not delete | `infra/cloud/offsite.sh` |

## What is kept, and how

| What | How it is protected |
|---|---|
| Book files, text, covers, audio | On the server's disk or in a private bucket. **Not encrypted by Audre.** The operator can read them |
| Notes, places, titles, settings | PostgreSQL, under forced row level security for each account |
| Passwords | scrypt, N=32768, r=8, p=3 |
| Sessions, access keys, invitations, reset links | Random, kept only as hashes |
| Two-step keys, message signing secrets, keys for voice and AI services | AES-256-GCM with a key made from `AUDRE_SECRET`. Each is tied to its account or its own number |
| Passkeys | Public keys only |
| Payments | Stripe has the cards. `billing` keeps account numbers, plans and Stripe's own numbers |
| Backups | On the server for 30 days. Encrypted on a second machine for 28 |

## Where we would look first

- **The parsers.** They take the most hostile input. Can a file get out of the `reader` container, reach the next person's file inside it, or hand back an answer that harms `web` or `worker`? Backups people restore are still opened in the worker. Pictures inside scanned PDFs have had the least testing.
- **Requests to addresses people choose.** Check name changes between lookup and connection, IPv6 forms, redirects and slow answers.
- **Queries that skip `db.as(account, …)`.** Accounts, sessions, links and the queue are used across accounts on purpose.
- **Two-step sign-in, passkeys and resets together.** Look for an order of steps that gets around one of them. We found and closed several.
- **The database user.** Row level security catches a forgotten condition in a query. It does not stop code that already runs as the application, which can name any account.
- **The page that lets an assistant in,** `/oauth/authorize`, and what stands behind it. Can someone get a code sent elsewhere, skip the question, or keep access after it was ended?
- **Limits under load:** speech held before it is made, plans that change in the middle of a month, many requests at once.
- **Signed links and caches,** including Cloudflare's and the service worker's.

## What we already found

On 2026-12-29 two separate reviews by AI agents read the code and attacked local copies: one the hosted service, one the apps. They are not a substitute for you. Everything below is fixed, and each fix has a test unless it says otherwise. The tests are `apps/cloud/test/security.test.ts` and `packages/ingest/test/hostile.test.ts`, and others beside the code they cover.

| Area | What was wrong |
|---|---|
| Accounts | Steps in the wrong order, or at the same moment, could weaken two-step sign-in, passkeys, resets and admin rights |
| Load | Many password checks, uploads, backups or feeds at once could use up memory or the processor. One IPv6 network counted as many visitors |
| Limits | Uploads at the same moment could pass the storage limit. Notes and covers had none |
| Files | Small PDF, Word, feed and backup files could unpack to gigabytes. Some sentences took minutes to split |
| Private network | A page could name a feed on another computer in the network. The service could be asked to fetch its own address |
| Local app | Another website could make it build a backup. A saved key was kept when the service's address changed |
| Assistants | One setting allowed both changes and fetching web pages |
| Billing | Two checkouts could be open at once. An account could be deleted while a failed payment was still being retried |
| Deletion | Finished deletions stayed in the list. After a hundred, new ones could have been delayed without end |
| Containers | The database and proxy had more rights than they need. Checked in CI and on the server, not by a unit test |

They found no way to read another account's books, no SQL or script injection, and no way to run code.

## What we know is still open

The list is under *Known gaps* in [THREAT-MODEL.md](THREAT-MODEL.md#known-gaps). Please spend your time on what is not in it, or show that something in it is worse than we say.

## How we would rate ourselves

By chapter of OWASP ASVS 5.0. This is our own view, not a certification, and nobody outside has checked it.

| Chapter | Our view |
|---|---|
| Encoding, validation | Strong. Every request body has a schema, queries take parameters, books become plain text blocks |
| Web frontend | Strong. Strict CSP, no other origins, no secrets in browser storage |
| API | Good. Limits by address and account. No limit across all requests |
| File handling | Good. Parsing runs apart, in a container without a network. The desktop app only has a thread with limits |
| Authentication | Good. Two-step sign-in is optional, except for admins. New passwords are compared with a public list of leaked ones, unless that list does not answer |
| Sessions | Strong. Hashed, listed, revocable, ended by a new password. Each one records whether it began with a second step |
| Authorization | Strong. Enforced again by the database, and tested at every address |
| Self-contained tokens | Not used |
| OAuth | Good, and new. Public clients only, exact return addresses, PKCE, renewal that notices copies. In `connections.ts` |
| Cryptography | Good. Standard library only. `AUDRE_SECRET` has no version, so changing it means entering some things again |
| Communication | Good. The oldest TLS version accepted is decided by the proxy or CDN in front |
| Configuration | Good. Read-only containers without privileges. Settings are in one file on the server |
| Data protection | Fair. Deletion is tested. Books are readable by the operator |
| Secure coding, architecture | Good. Locked dependencies, license checks and a list of parts in every build |
| Logging | Good. Private text stays out, and admin actions are listed. People see 90 days of sign-ins and changes to their account, and get an email when an unknown browser signs in |
