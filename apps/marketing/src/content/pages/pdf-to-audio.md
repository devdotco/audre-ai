---
title: PDF to audio, free and offline
heading: Turn a PDF into audio
description: Audre reads PDFs aloud on your own computer, and leaves out the page numbers and headers that ruin most attempts.
group: guide
---
## Why PDFs are hard to listen to

A PDF does not store paragraphs. It stores letters and where to put them on the page. A program that reads them in order will happily announce the page number in the middle of a sentence, repeat the title of the report at the top of every page, and say "infor" and "mation" as two words because the line broke there.

Audre rebuilds the text first:

1. **It groups letters into lines, and lines into paragraphs,** using their size and position. Pages with columns are read one column at a time, and text beside a table or chart is kept apart from it. This goes wrong on some pages, mostly those with many charts. Forms are read box by box, along the lines drawn on the page.
2. **It removes what repeats.** Page numbers and running headers or footers are dropped, and Audre tells you how many it left out.
3. **It joins split words.** A word broken by a hyphen at the end of a line becomes one word again.
4. **It finds chapters** from the PDF's own outline, or from the larger type used for headings.

## How to do it

1. Add the PDF by dropping it on the library window.
2. Read any note at the top. Audre says there if it skipped pages.
3. Press play, or choose **Export audio** to make a file.

From the command line, the same thing is:

```
pnpm audre add report.pdf
pnpm audre export <book id> --format mp3
```

## Seeing the printed page

Tables, figures and formulas are sometimes easier to look at. Choose **More**, then **Show the original pages**, and Audre shows the PDF as it was printed and turns the pages as it reads. You can start listening from any page.

## Papers and reports

Academic writing is full of marks made for the eye. By default Audre leaves out citation numbers such as [3, 7], web addresses, footnotes, formulas on their own line, the loose text of charts and tables, and the list of references at the end, and reads "Fig. 2" as "figure 2" and "pp. 40–44" as "pages 40 to 44". Try it:

[[speech]]

Tables are shown with their rows and columns, also when they go on over a page. A complicated one can come out as plain text or with a cell out of place, so check important numbers on the printed page. While you listen, tables and blocks of code are skipped unless you turn them on in Settings. So are formulas on their own line, because PDFs rarely store them in a way that can be read as text. If you turn them on, expect them to sound wrong. Mathematics inside a sentence is read, and long expressions are hard to follow by ear.

## When it will not work

**Scans.** If the PDF is a set of photographs of pages, Audre says so and offers to read the pictures. That happens on your computer and takes a few seconds a page. It knows English print, not handwriting, and gets some words wrong. A 29-page book from an old library took about a minute on an M4 Mac.

**Passwords.** Protected PDFs have to be unlocked by you before they can be added.

**Very large files.** The limit is 250 MB.

**Unusual layouts.** Magazines, forms and slides place text freely, and the order can come out wrong. If you have the same document as EPUB or Word, use that instead. Those formats store the reading order.

## Your document stays with you

The PDF is opened by the program on your computer and is never uploaded. That matters for contracts, medical papers and drafts that are not yours to share. [How Audre handles files](/security)

[[get]]
