# Running the hosted service

`apps/cloud` serves many people from one address, with separate accounts. It is for operators. For your own library, use the local app or the ordinary Docker setup in [DEPLOYMENT.md](DEPLOYMENT.md), which need none of this.

> One copy runs at app.audre.ai, open to everyone since 2026-12-30. See [ACCEPTANCE.md](ACCEPTANCE.md) for what was tested.

## Parts

| Part | Does | Needs |
|---|---|---|
| `web` | The interface, `/api/v1`, accounts | PostgreSQL, file storage |
| `reader` | Opens books, pages and feeds, which may be made to do harm | A socket shared with the other two. No network, keys, database or stored files |
| `worker` | Hands files to the reader, makes speech, audiobooks and backups, deletes old files | The same as `web`, plus the voice model and FFmpeg |
| PostgreSQL | Accounts, books, places, notes, usage and the queue | An ordinary database user. Audre refuses a superuser |
| File storage | Book files and audio | A private folder, or a private S3 or R2 bucket |

## Start

```sh
cd infra/cloud
# .env: AUDRE_ORIGIN, POSTGRES_PASSWORD, AUDRE_DB_PASSWORD (letters and digits only),
# and AUDRE_SECRET (32 or more random characters, never changed)
docker compose build web
docker compose up -d --wait
docker compose exec web node apps/cloud/src/main.ts invite ann@example.com --hours 5 --gb 2
```

The last command prints a link to send to that person. The link works once, for 14 days. The worker downloads the voice, about 107 MB, on its first start.

On a server of its own, add `AUDRE_HOSTNAME` and `AUDRE_TRUST_PROXY=1` to `.env`, point that name at the server, open ports 80 and 443, and start with `docker compose --profile proxy up -d`. Caddy then gets and renews the certificate. It works with or without Cloudflare in front.

Set `AUDRE_OWN_ADDRESSES` to the server's public IPv4 and IPv6 addresses, with a comma between them. Audre then refuses to fetch web pages, feeds or services from itself.

Or put your own proxy with TLS in front of `127.0.0.1:4748`. Set `AUDRE_TRUST_PROXY=1` **only** if that proxy adds the visitor's address as the last entry of `X-Forwarded-For`. Without it, everyone shares one sign-in limit. Allow uploads of 100 MB and requests of up to 3 minutes. Behind Cloudflare, which stops waiting sooner, a large import or backup can appear to fail while it finishes. Reload the library to see it.

## Email and open sign-up

| Setting | Effect |
|---|---|
| `AUDRE_SMTP_URL`, `AUDRE_MAIL_FROM` | Email through any SMTP service. People can reset passwords and change their address themselves. Many hosts, Hetzner included, block ports 25 and 465: use `smtp://` with port 587, which Audre only uses encrypted |
| `AUDRE_TERMS_URL`, `AUDRE_PRIVACY_URL`, `AUDRE_TERMS_VERSION` | Your own terms, accepted at sign-up. The version and date are kept with the account |
| `AUDRE_SIGNUP=1` | Anyone can join with a link sent to their address. Needs both of the above |
| `AUDRE_SIGNUP_HOURS`, `AUDRE_SIGNUP_GB` | What a new account gets without a plan. Nothing, unless set |
| `AUDRE_LEAKED_PASSWORDS=off` | New passwords are no longer compared with the public list of leaked ones at Have I Been Pwned. Otherwise, the first 5 of 40 characters of a hash go there. Your privacy policy should say so |

Sign-up and reset requests give the same answer whether or not the address has an account. Limits: 3 messages an hour to one address, 10 from one visitor and 300 in all. Messages hold nothing a visitor typed. Turn off click tracking at your mail service, because it would send the secret links through another company.

For paid plans, see [BILLING.md](BILLING.md).

## Everyday commands

Run each with `docker compose exec web node apps/cloud/src/main.ts …`

| Command | Effect |
|---|---|
| `invite [email] --hours 5 --gb 2` | An invitation with its monthly speech and storage |
| `reset <email>` | A password link for one hour. Check who is asking first. Using it removes passkeys, and admin rights if two-step sign-in is off |
| `disable <email>`, `enable <email>` | Lock or unlock an account, and sign it out |
| `two-step-off <email>` | For someone who lost their phone and recovery codes. Check who is asking first |
| `admin <email>`, `admin-off <email>` | Let someone use the admin page, or stop that. Needs `AUDRE_SECRET` |
| `block <email> <book>`, `unblock <email> <book>` | Close one book after a complaint, or open it again, and email its owner. See [INCIDENTS.md](INCIDENTS.md#a-copyright-complaint). `blocked` lists them |
| `stats` | Totals for current accounts. Never names, titles or content |

## Watching it

`/api/v1/ready` answers 200 only when the database does. It also lists waiting work: alert when `oldestSeconds` for `speech` passes 10, or for `import` passes 120. `stats` shows failed jobs.

Logs hold where an error happened, never its message, because a message can contain book text.

## More speed

For how many people need how many workers, see the capacity plan in [COST-MODEL.md](COST-MODEL.md#capacity-plan).

Speech is kept for 30 days after it was last played. When less than a fifth of the disk is free, that becomes 7 days, and below a tenth, one day. Remaking it does not count against anyone's hours in the same month. With a bucket it is always 30 days.

One worker makes speech for one listener at a time. Start more on other machines with the same database and an S3 bucket. Each takes work nobody else has. Each needs its own `AUDRE_WORK_DIR` and a `reader` beside it. Measure a server with `audre bench` before promising anything.

## When something stops

| What | What happens |
|---|---|
| A worker | Its work returns to the queue at once, or after a minute if it crashed. Finished sentences are kept |
| The same work fails three times | It is marked failed, its allowance is given back, and the person can retry an audiobook |
| The web server | Nothing is lost. Waiting work continues |
| The billing service | Last known plans count for a day. An allowance from an invitation always counts |
| File storage | Requests fail and are retried. A book is listed only when all its files are stored |

## Backup, upgrade and rollback

1. Copy `infra/cloud/audre.cron` to `/etc/cron.d/audre`. It runs these scripts, which need `rsync`:

   | Script | When | What |
   |---|---|---|
   | `backup.sh` | Every night | Copies the database, payment records and book files to `/var/backups/audre/<date>`, and keeps 30 days. Speech is left out, because it can be made again |
   | `offsite.sh` | After each backup | Sends it, encrypted, to another machine. Does nothing until you set that up, below |
   | `check-backup.sh` | Every week | Restores the newest copy into a database of its own, and compares every book's file with its checksum |
   | `watch.sh` | Every 10 minutes | Emails the admins when the service, the disk, the queue or the backups need a look, and again when all is well |

   **These copies are on the same server.** Losing the server loses both, so set up a second place:
   - Install `restic`, and make a repository on another machine. Its [rest-server](https://github.com/restic/rest-server) with `--append-only` is a good choice, because a stolen server can then add copies but not delete any.
   - Put `RESTIC_REPOSITORY`, `RESTIC_PASSWORD` and, for a certificate of your own, `RESTIC_CACERT` in `/etc/audre-offsite.env`, readable only by root. Run `restic init` with them once. **Keep the password somewhere else too.** Without it the copies cannot be opened.
   - On the other machine, run this every day: `restic forget --group-by host --keep-within 28d --prune`. Each night has its own folder name, so without `--group-by host` nothing would ever be deleted. Check that nothing copies that machine and keeps it for longer than you promise.
   - `offsite.sh check` fetches the newest copy back and tests it. The weekly job runs it.
2. Upgrade with `docker compose build web`, then `docker compose up -d --wait`. The database updates itself, one server at a time.
3. An older version refuses a newer database. To go back, stop `web` and `worker`, restore `database.dump` with `pg_restore --clean`, and copy `files` back into the volume, owned by user 1000.
4. **Restoring an old backup brings back accounts and books people have since deleted.** Keep backups for a short, published time, and repeat the deletions after a restore.

`AUDRE_SECRET` seals the two-step sign-in keys. Keep a copy away from the database backup. If it is lost or changed, people with two-step sign-in cannot get in until you run `two-step-off` for them, and keys for voice services and signing secrets have to be entered again.

## What it promises people

- Books are sent to the service and opened there. This is **not** end-to-end encrypted, and the interface says so.
- At the monthly limit, new speech stops. Nothing extra is charged. The same speech counts once a month, even if it is made again.
- Deleting a book or an account removes its rows at once and its files within seconds, once a worker is running. Backups are the exception.
- People can take their library with them. A backup opens in the local app.

## Syncing with the app

A person makes an access key in their account, and enters it in the app under Settings, Sync. They choose one of these:

| Choice | What is sent |
|---|---|
| Neither (the start) | Nothing |
| Places and notes | Places, notes, titles, authors and tags, only for books that are in both. A book the account lacks is never mentioned |
| Whole books too | Those, and every book in both directions |

It runs every minute while the app is open. For each place, note and title, the newest change wins. Deleting a note deletes it everywhere. Deleting a book deletes it only where it was done, and sync does not bring it back. To get it back, add it again or reconnect. Audio is never sent.

## Scanned pages, loose text and messages to other servers

| Feature | Limit |
|---|---|
| Reading scanned pages | `AUDRE_SCAN_PAGES` a month for each account. 600, unless set. One scan at a time, on its own line, so it never holds up a listener's place in the queue, though both use the same processor |
| `POST /audio/speech` | 4,096 characters, counted against the monthly hours. The text and sound are files, never part of a job, and go within an hour |
| Notes | 20,000 and 10 MB for each account |
| Uploads and backups | Count against storage from the moment they start. One backup at a time for each account, kept for an hour |
| `/hooks` | Five addresses for each account. Needs `AUDRE_SECRET`, which seals the signing secrets. Only https, never a private address, and redirects are not followed. Eight tries over about three hours |

## Assistants

`POST /api/v1/mcp` speaks the Model Context Protocol, one message for each request. It takes only keys made for an assistant, under Account. Those keys read books and notes there and open no other address. 300 messages in 15 minutes for each account. 

Assistants that send people to a sign-in page use OAuth 2.1, as MCP of 2025-11-25 describes it. They find everything from the 401 answer. Nothing needs to be set up.

- The page is `/oauth/authorize`. It names the website the person will be sent to, which cannot be faked, before the name the assistant gives itself, which can.
- An assistant proves who it is with a document at its own https address, or registers itself. There are no client secrets. PKCE is required.
- Codes work once, for two minutes. Passes last an hour and are renewed. Using an old renewal again after two minutes ends the connection, because someone has a copy.
- A new password, turning on two-step sign-in, or locking the account ends every connection.

## Passkeys

People add them under Account. They work only at the host name in `AUDRE_ORIGIN`, so moving to another name ends all of them. One counts as two steps, also for the admin page. Resetting a password by link removes them, in case someone else added one.

## Noticing someone else

- Each browser gets a random mark in a cookie, kept for 400 days, also after signing out. The database holds only a hash of it, different for each account.
- With email set up, a sign-in from a browser without a known mark sends a message. So do a new password and a new access key.
- Under Settings, people see 90 days of sign-ins and changes. A right password with a wrong code is listed too. Browsers are named by family, such as "Firefox on Windows". No internet address is kept.
- A new password forgets every other browser.

## Voices with a person's own key

Needs `AUDRE_SECRET`, which seals the keys. The service must follow the OpenAI speech format, at a public https address. Audre says one word when it is added, to check the key.

- Text is counted against the person's own monthly limit before it is sent, and a failure is never repeated by itself, because the service may have charged for it.
- It uses none of the monthly hours, but needs an account that has some.
- These jobs have their own lines in the worker, one of each kind at a time for each person, so a slow service holds up only its owner.
- Speech goes 30 days after it was last played. Hearing it again then asks the service again.

## Offline listening

The interface installs a service worker. It stores only books a person asks to keep, never other private answers. Signing out, deleting the account or someone else signing in on that browser removes them.

## Not built

Team accounts.

## The admin page

`#/admin`, linked from Settings for admins. It shows totals, waiting and failed work, and each account's address, limits, hours used and last visit. It never shows titles, notes or what anyone listens to.

An admin can invite people, change free limits, send a password link, and lock or unlock an account. They need two-step sign-in and a browser: access keys do not work. For everyone else the page does not exist. One admin cannot change another. When email is set up, password links go only to the account's owner. Without it, the admin sees the link and must check who is asking.

Everything an admin does is listed on the page. Entries point at accounts, so deleting an account takes its address out of the list.
