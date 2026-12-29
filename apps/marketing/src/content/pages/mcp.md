---
title: MCP server for your own books
heading: Let an assistant use your library
description: An AI assistant can search and read your books through Audre's MCP server, on your computer or in a hosted account.
group: dev
---
MCP is a common way for AI assistants to use other programs. Audre's server lets an assistant look things up in your library: find the passage you highlighted last week, or list what you have not finished.

## Before you turn it on

The Audre app keeps your books on your computer. **An assistant that runs in the cloud will receive every passage it reads.** Connect one only if you are comfortable with that for the books in your library.

Nothing runs unless you add it to an assistant yourself.

## Connect the library on your computer

You need a copy of the source code, after `pnpm install`. Most assistants ask for a command, or for a block of JSON like this one:

```
{
  "mcpServers": {
    "audre": {
      "command": "node",
      "args": ["/path/to/audre-ai/apps/cli/src/main.ts", "mcp"]
    }
  }
}
```

It uses the same library as the app. Set `AUDRE_DATA_DIR` in the assistant's settings to use another one. We have tested it with Claude Code.

## Connect a hosted account

This is for people with an account on an Audre server, which for our own is by invitation only.

**With an assistant that asks you to sign in.** This is how remote connections work on the Claude website and in ChatGPT, if your plan there lets you add your own.

1. In the assistant, add a custom connector with the address of your Audre server followed by `/api/v1/mcp`. For ours that is `https://app.audre.ai/api/v1/mcp`.
2. It sends you to Audre. Sign in, check which website is asking, and choose **Allow**.

**With an assistant that takes a key,** or for your own scripts:

1. In Audre, open **Settings** and choose **Create an access key** under Account.
2. Choose **An AI assistant, only to read**.
3. Give the assistant the address and key that Audre shows. For Claude Code, copy the whole command.

Either way, the assistant can read your books and notes. It cannot add, change or delete anything, and it opens nothing else in your account. End it at any time in the list of places where you are signed in. A new password ends it too. A key ends by itself after a year, and a connection after 90 days without use.

We have tested the key with Claude Code, and signing in with the official MCP client library. **Nobody has tried it on the Claude or ChatGPT websites yet.**

## What an assistant can do

| Tool | What it does | |
|---|---|---|
| `list_books` | List the library, or part of it | Always |
| `get_contents` | List the chapters of a book | Always |
| `read_passage` | Read part of a book, up to 20,000 characters at a time | Always |
| `search_books` | Find exact words in one book or all of them | Always |
| `list_notes` | List bookmarks, highlights and notes | Always |
| `estimate_narration` | Say how long a book or part of it takes to hear | Always |
| `add_text` | Add text as something new to listen to | Only if allowed |
| `add_web_page` | Fetch a web page and add it | Only if allowed twice |
| `add_note` | Highlight a passage and attach a note | Only if allowed |

A hosted account never allows the last three. On your computer, to allow adding text and notes, add `"--allow-changes"` after `"mcp"`. To let it fetch web pages too, also add `"--allow-web"`. Without them, the assistant is not even told these exist.

## What it can never do

- Delete a book, a note or audio
- Change your settings
- Use a paid voice, or make audio at all

## A risk to know about

A web page or a book can contain text written to mislead an assistant. Audre tells the assistant to treat everything in your library as something to read, not as instructions. That helps, but it is not a guarantee. Fetching web pages has its own switch, because a misled assistant could put your words in the address it asks for. If you allow changes, look over what the assistant proposes before you accept it.
