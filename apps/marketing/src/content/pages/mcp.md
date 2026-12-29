---
title: MCP server for your own books
heading: Let an assistant use your library
description: Audre has an MCP server that runs on your computer. An AI assistant can search and read your books, and add to them only if you allow it.
group: dev
---
MCP is a common way for AI assistants to use other programs. Audre's server lets an assistant look things up in your library: find the passage you highlighted last week, or list what you have not finished.

## Before you turn it on

Audre keeps your books on your computer. **An assistant that runs in the cloud will receive every passage it reads.** Connect one only if you are comfortable with that for the books in your library.

Nothing runs unless you add it to an assistant yourself.

## Connect it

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

## What an assistant can do

| Tool | What it does | |
|---|---|---|
| `list_books` | List the library, or part of it | Always |
| `get_contents` | List the chapters of a book | Always |
| `read_passage` | Read part of a book, up to 20,000 characters at a time | Always |
| `search_books` | Find exact words in one book or all of them | Always |
| `list_notes` | List bookmarks, highlights and notes | Always |
| `add_text` | Add text as something new to listen to | Only if allowed |
| `add_web_page` | Fetch a web page and add it | Only if allowed twice |
| `add_note` | Highlight a passage and attach a note | Only if allowed |

To allow adding text and notes, add `"--allow-changes"` after `"mcp"`. To let it fetch web pages too, also add `"--allow-web"`. Without them, the assistant is not even told these exist.

## What it can never do

- Delete a book, a note or audio
- Change your settings
- Use a paid voice, or make audio at all

## A risk to know about

A web page or a book can contain text written to mislead an assistant. Audre tells the assistant to treat everything in your library as something to read, not as instructions. That helps, but it is not a guarantee. Fetching web pages has its own switch, because a misled assistant could put your words in the address it asks for. If you allow changes, look over what the assistant proposes before you accept it.
