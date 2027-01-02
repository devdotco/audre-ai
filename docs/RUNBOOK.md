# Runbook

For whoever builds, runs or looks after Audre. Each part gives the commands and points to the page with the detail.

## Where things are

| Folder | Holds |
|---|---|
| `apps/server` | The local app's server. `apps/web` is its interface, `apps/desktop` wraps both in Electron, `apps/cli` is the `audre` command |
| `apps/cloud` | The hosted service: `web`, `worker` and `reader` |
| `apps/billing` | Plans and payments through Stripe. Optional |
| `apps/marketing` | The website |
| `packages/document-format`, `ingest`, `library` | Reading a file into sentences, opening it safely, and storing it locally |
| `packages/tts-contract`, `kokoro`, `providers`, `narration` | What a voice must do, our voice, other voices, and turning sentences into audio |
| `packages/client`, `mcp` | Using Audre from other programs and from AI assistants |
| `infra/cloud` | Docker Compose, backups and watching for the hosted service |
| `tests`, `scripts` | Browser, desktop and Docker tests, and checks on licenses |

Diagrams are in [ARCHITECTURE.md](ARCHITECTURE.md). The app describes its own API at `/api/v1/openapi.json`.

## On your own computer

Needs Node 24 or later. FFmpeg is needed only for audiobook files.

```sh
npm install --global pnpm      # Node 25 and later no longer bring corepack
pnpm install
pnpm build                    # the interface
pnpm audre model install      # the voice, about 107 MB, checked by checksum
pnpm start                    # http://localhost:4747
```

`pnpm dev` serves the interface with live reloading, and needs `pnpm start` beside it. Set `AUDRE_DATA_DIR` while experimenting, or you will use your real library.

## Tests

| Command | Covers | Needs |
|---|---|---|
| `pnpm check` | Lint, types, unit tests, build, licenses | PostgreSQL's programs for the hosted tests, which are skipped without them |
| `pnpm test:e2e` | The app in a browser, with the real voice | A voice model |
| `pnpm test:hosted` | The hosted service in a browser | PostgreSQL's programs and a voice model |
| `pnpm build:site && pnpm test:site` | The website | |
| `pnpm build:desktop`, then `node tests/desktop.mjs <executable> <model folder>` | The packaged app | A voice model |

Each run works in a temporary folder of its own and removes it. CI runs all of these on every pull request, plus the Docker setups and a search for keys committed by mistake. `main` accepts only pull requests that pass.

## Docker and servers

- One person or household: [DEPLOYMENT.md](DEPLOYMENT.md)
- Many people with accounts, including backups, upgrades, rollback and what to do when a part stops: [HOSTED.md](HOSTED.md)
- Something urgent: [INCIDENTS.md](INCIDENTS.md)

### Before a change goes live on the hosted service

1. All checks on the pull request pass, and it is merged
2. `infra/cloud/backup.sh` has just run. An older version refuses a newer database, so this copy is the way back
3. `git pull`, then build `web`, `reader` and, if used, `billing`
4. `docker compose up -d --wait`, with the profiles in use
5. `/api/v1/ready` answers 200
6. Try the changed part with a temporary account, then delete that account

There is no staging server. The nearest things are `pnpm test:hosted`, which runs the real service on your computer, and CI, which starts the whole Docker setup. If you add one, give it its own database, secret and domain, a Stripe test key, and no copy of real accounts.

## Settings

Names and purposes only. Keep the values in `.env` or your host's secret store, never in Git. A test fails if a setting in the code is missing here.

### Local app and command line

| Name | Purpose |
|---|---|
| `AUDRE_HOST`, `AUDRE_PORT` | Where to listen |
| `AUDRE_PASSWORD`, `AUDRE_ALLOWED_HOSTS` | Needed to open it to a network |
| `AUDRE_DATA_DIR`, `AUDRE_MODEL_DIR`, `AUDRE_WEB_DIR` | Folders for the library, the voice and the interface |
| `AUDRE_FFMPEG` | Path to FFmpeg, if it is not found |
| `AUDRE_SOURCE_URL` | Where people can get the source of the version you run |

### Hosted service

| Name | Purpose |
|---|---|
| `AUDRE_ORIGIN` | The public address, with `https://` |
| `AUDRE_SECRET` | Seals sign-in keys and people's service keys. Never change it. Keep a copy apart from the backups |
| `AUDRE_DATABASE_URL` | The database, as an ordinary user |
| `POSTGRES_PASSWORD`, `AUDRE_DB_PASSWORD` | For Compose, which makes the database and that user |
| `AUDRE_FILES_DIR` | Book files on this server's disk |
| `AUDRE_S3_ENDPOINT`, `AUDRE_S3_BUCKET`, `AUDRE_S3_REGION`, `AUDRE_S3_KEY`, `AUDRE_S3_SECRET` | Or in a private bucket |
| `AUDRE_READER` | The socket where the reader opens files |
| `AUDRE_WORK_DIR` | A worker's temporary files. Never shared between workers |
| `AUDRE_THREADS` | Cores for speech |
| `AUDRE_SCAN_PAGES` | Scanned pages per account each month |
| `AUDRE_HOSTNAME` | The name the bundled Caddy gets a certificate for |
| `AUDRE_TRUST_PROXY`, `AUDRE_OWN_ADDRESSES` | Your proxy may name visitors, and addresses Audre must never fetch from |
| `AUDRE_SMTP_URL`, `AUDRE_MAIL_FROM` | Email. The address holds the mail service's password |
| `AUDRE_SIGNUP`, `AUDRE_SIGNUP_HOURS`, `AUDRE_SIGNUP_GB` | Open sign-up, and what a new account gets |
| `AUDRE_PART_OF` | Only for the copy that is TLK.ai Books: `tlk` gives it that name and look. Leave it out on your own server |
| `AUDRE_PASS_SECRET` | Only there: shared with TLK.ai, so its sign-in also opens an account here. Whoever has it can open any account without two-step sign-in, so keep it like `AUDRE_SECRET` |
| `AUDRE_TERMS_URL`, `AUDRE_PRIVACY_URL`, `AUDRE_TERMS_VERSION` | Your terms |
| `AUDRE_LEAKED_PASSWORDS` | `off` stops the check against leaked passwords |
| `AUDRE_BILLING_URL`, `AUDRE_BILLING_TOKEN` | The billing service, and the secret shared with it |
| `AUDRE_NOTICE_SECONDS` | How often to look for payment messages to send |

### Billing

| Name | Purpose |
|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_ACCOUNT_ID`, `STRIPE_WEBHOOK_SECRET` | The Stripe account. The key must belong to the named account |
| `AUDRE_BILLING_LIVE`, `AUDRE_BILLING_OPEN` | Allow a live key, and open checkout. Both are off unless set |
| `AUDRE_BILLING_TAX` | Stripe Tax |
| `AUDRE_BILLING_PLACES` | The most people who may have a plan at once. No limit unless set. Count about 20 for each worker, see [COST-MODEL.md](COST-MODEL.md) |
| `AUDRE_BILLING_SELLER` | The Stripe account's public name, when it differs from Audre. People are told they may see it |
| `AUDRE_BILLING_HOST`, `AUDRE_BILLING_PORT`, `AUDRE_BILLING_DATA_DIR`, `AUDRE_BILLING_RETURN_URL` | Where it listens, keeps its records and sends people back |

### Website

| Name | Purpose |
|---|---|
| `AUDRE_SITE_LIVE` | Lets search engines in. Set when building |
| `AUDRE_MOVED_TO` | While building the website: an address, such as `https://tlk.ai/books`. Every page then only sends people to the same page there. Set on audre.ai |
| `AUDRE_LIBRARY` | Shows the free library. Set when building. Books then come from GitHub, at the approved version |
| `AUDRE_PAYLOAD_URL`, `AUDRE_PAYLOAD_TENANT` | Where articles come from |
| `AUDRE_CLOUD_URL` | The hosted service whose plans the pricing page shows |

### Backups, set on the server

| Name | Purpose |
|---|---|
| `AUDRE_BACKUP_DIR`, `AUDRE_BACKUP_DAYS` | Where copies go, and for how long |
| `AUDRE_OFFSITE_SETTINGS` | The file with `RESTIC_REPOSITORY`, `RESTIC_PASSWORD` and `RESTIC_CACERT` |

### Tests only

`AUDRE_CHROMIUM`, `AUDRE_REQUIRE_POSTGRES`, `AUDRE_SHOTS`, `AUDRE_TEST_MODELS`, `AUDRE_TEST_PG_BIN`, `AUDRE_TEST_TEMP`

## What is known, and what is not

| Question | Page |
|---|---|
| What was tested, how, and what was not | [ACCEPTANCE.md](ACCEPTANCE.md) |
| Which systems have a build | [RELEASE.md](RELEASE.md) |
| Speed, costs and how many people a server can take | [COST-MODEL.md](COST-MODEL.md) |
| Threats, and a guide for a security reviewer | [THREAT-MODEL.md](THREAT-MODEL.md), [SECURITY-REVIEW.md](SECURITY-REVIEW.md) |
| Licenses of everything included | [LICENSE-AUDIT.md](LICENSE-AUDIT.md) |
| Open legal questions | [LEGAL.md](LEGAL.md) |
| What is left, in order | [NEXT-STEPS.md](../NEXT-STEPS.md) |
