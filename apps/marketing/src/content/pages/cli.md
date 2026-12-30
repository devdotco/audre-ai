---
title: Audre on the command line
heading: Audre on the command line
description: Add books, make audiobooks and measure your computer without opening a window.
group: dev
---
Run these from a copy of the source code, once it is [installed](/download). If your computer does not know the word `pnpm`, put `npx` in front: `npx pnpm audre list`.

## Get the voice

```
pnpm audre model install
```

Add `high` for the full-precision version. `model status` shows what is installed.

## Say something

```
pnpm audre speak "The kettle is on." --out kettle.wav --voice bf_emma
```

`pnpm audre voices` lists all the voices.

## Make an audiobook

```
pnpm audre add novel.epub
pnpm audre list
pnpm audre export 3f2a --format m4b --out novel.m4b
```

The book id can be shortened as long as only one book matches. To make only some chapters, add `--chapters 1,2`.

Press Control-C to stop. Finished sentences are kept, so the same command carries on from there.

## A folder at a time

```
for f in papers/*.pdf; do pnpm audre add "$f"; done
```

`pnpm audre list --json` gives output that other programs can read.

## All commands

| Command | What it does |
|---|---|
| `model status`, `install`, `remove` | Manage the voice |
| `voices` | List voices |
| `speak "text"` | Make a WAV file from text |
| `add` | Add files or web addresses |
| `list` | Show the library |
| `export` | Make an audiobook |
| `remove` | Delete a book, its notes and audio |
| `backup`, `restore` | Save or bring back a library |
| `mcp` | Let an [assistant](/mcp) use the library |
| `bench` | Measure your computer |

Commands that delete or replace something need `--yes`.

## Where things are kept

`pnpm audre help` prints the folder. Set `AUDRE_DATA_DIR` to use another one, which is wise when you are trying things out. Close the desktop app first if both would use the same library.

Exit status 0 means success, 1 means something failed, and 2 means the command was not understood.
