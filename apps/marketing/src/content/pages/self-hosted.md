---
title: Self-hosted text to speech with Docker
heading: Run Audre on your own server
description: Put Audre on a home server or a small rented one, and listen from any device with a browser.
group: open
---
This is for one person or a household. Everyone who signs in shares the same library, because there are no separate accounts.

## With Docker

From a copy of the source code:

```
cp .env.example .env     # then set AUDRE_PASSWORD
docker compose up -d
```

Audre is then at `http://localhost:4747` on that machine. Your library lives in a Docker volume named `audre-data`. The container runs with a read-only file system and without special privileges, and is allowed 3 GB of memory.

We build and start this setup automatically on ordinary servers (x64) whenever the code changes. It has not been tested on ARM machines such as a Raspberry Pi, and nobody has yet run it day to day for months.

## With Node.js

```
corepack enable
pnpm install
pnpm build
pnpm start
```

You need Node.js 24 or later. Install FFmpeg as well for M4B and MP3 files.

## Opening it to other devices

By default Audre answers only to the computer it runs on. Three things are needed before other devices can reach it.

**1. A password.** Set `AUDRE_PASSWORD` to 12 characters or more. Audre will not start on a network without one. After ten wrong tries, it stops accepting passwords for a minute.

**2. The right name.** Set `AUDRE_ALLOWED_HOSTS` to the address you will use, such as `books.example.com`.

**3. An encrypted connection.** Put a web server that handles HTTPS in front. With Caddy, this is the whole configuration:

```
books.example.com {
  reverse_proxy 127.0.0.1:4747
}
```

Allow uploads of up to 250 MB in that server. Without HTTPS, anyone on the same network could read your password.

A private network such as Tailscale or WireGuard is a good alternative to opening a port to the whole internet.

## Settings

| Name | What it does |
|---|---|
| `AUDRE_HOST` | Address to listen on. The default is this computer only |
| `AUDRE_PORT` | The default is 4747 |
| `AUDRE_PASSWORD` | Needed on a network |
| `AUDRE_ALLOWED_HOSTS` | Names people use to reach it, separated by commas |
| `AUDRE_DATA_DIR` | Where the library is kept |
| `AUDRE_MODEL_DIR` | Where the voice is kept, if somewhere else |
| `AUDRE_SOURCE_URL` | A link to your source, if you run a changed version for others |

## Backups and updates

Use **Back up library** in Settings, or `pnpm audre backup library.zip`. The file holds your books, notes and places. It leaves out audio, which can be made again, and any keys.

Back up before each update. New versions change the database by themselves, and an older version will refuse to open it. To go back, start the old version with an empty folder and restore the backup.

## How big a server

One listener on an M4 Mac uses a fraction of it. We have not measured rented servers yet. Try the built-in test on yours before you count on it:

```
pnpm audre bench
```

A result below 1 for the time needed per second of audio means it can keep up with one listener. Lower is better.

[[get]]
