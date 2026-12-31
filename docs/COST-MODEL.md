# Cost model

## Measured on an Apple M4, 10 cores, 16 GB

From `pnpm audre bench --threads 4 --concurrency 1,10,50` on 2026-12-28. Raw output: [benchmark-m4.json](benchmark-m4.json).

| Listeners at once | Real-time factor | First audio, median | First audio, 95th percentile |
|---|---|---|---|
| 1 | 0.109 | 0.4 s | 1.2 s |
| 10 | 0.107 | 3.8 s | 6.5 s |
| 50 | 0.109 | 16.7 s | 33.2 s |

One process makes about 9 seconds of audio per second. That is ample for one person. It could keep about 9 listeners supplied at normal speed, but if many press play at once they wait. A hosted service needs a pool. Peak memory was 753 MB.

A 20 min 56 s M4B export took 171 s while other work ran.

A whole book of 142,000 characters, 2 h 13 min of audio, took 17 minutes at low priority on the same computer.

## Hosted price per million characters

Published figures for DeepInfra disagreed on 2026-12-28: $0.62, $0.80 and $0.99. Confirm with the provider. The price is a setting, never fixed in code.

At the measured 55,500 characters per audio hour:

| | At $0.62 | At $0.99 |
|---|---|---|
| One audio hour | $0.034 | $0.055 |
| 80,000-word book (480,000 characters, about 8.6 h) | $0.30 | $0.48 |
| Cloud plan, all 50 h used (2.78 M characters) | $1.72 | $2.75 |
| Pro plan, all 100 h used (5.55 M characters) | $3.44 | $5.49 |

After a 15% store fee, $7.99 leaves $6.79 and $14.99 leaves $12.74, before storage, failed requests, support and tax. The owner approved these prices on 2026-12-28. They went on sale on 2026-12-30.

## Measured on the hosted server

A Hetzner CX23, 2 shared cores of an AMD EPYC (Rome), 4 GB, in Falkenstein. $7.79 a month with backups, before tax. `audre bench --threads 2 --concurrency 1,1,2,3` in the Docker image on 2026-12-29, with nothing else running.

| Listeners at once | Real-time factor | First audio, median | First audio, 95th percentile |
|---|---|---|---|
| 1 | 0.57 to 0.68 | 2.2 to 2.6 s | 6.3 to 8.4 s |
| 2 | 0.55 | 7.0 s | 20.7 s |
| 3 | 0.54 | 6.9 s | 20.4 s |

Speech is made 1.5 to 1.8 times faster than it plays. That keeps one person supplied with new speech, not two at the same moment. Speech already made is stored and costs nothing to play again. With the database and web server running too, expect a little less. Peak memory was 750 MB.

The worker must use both cores. With one, as the app does on a two-core computer, the factor was 0.93, and 1.09 through the whole service. With both, it is 0.74 through the whole service.

### A larger server, since December 31, 2026

The hosted service moved to a Hetzner CX33: 4 shared cores of the same processor, 8 GB, about $11.99 a month with backups, before tax. Six sentences of different lengths, twice each, with the engine alone in the running worker's container:

| Cores used | Times faster than speech |
|---|---|
| 4 | 3.3 to 3.4 |
| 3 | 3.0 to 3.1 |
| 2 | 2.4 |

That is enough for one person at 2×. Several listeners at once, and the speed through the whole service, were not measured on it. The capacity plan below still counts in CX23 servers.

## Capacity plan

A calculation from the measurements above, not a load test. Nobody has run more than one worker.

It assumes that an active person hears 10 hours of new speech a month, that 15% of a day's listening falls in its busiest hour, and that a worker is kept at most 70% busy. Then one person in 20 listens at the busiest moment. Playing speech again costs nothing.

| Active people | Listening at once | CX23 workers | Their price a month | The same speech bought at $0.62 to $0.99 per million characters |
|---|---|---|---|---|
| 100 | 5 | 5 | $39 | $34 to $55 |
| 1,000 | 50 | 41 | $319 | $344 to $549 |
| 10,000 | 500 | 408 | $3,178 | $3,441 to $5,495 |

| Sentences made at once | CX23 workers so that nobody waits for another |
|---|---|
| 1 | 1 |
| 10 | 9 |
| 50 | 41 |

What this means:

- **Making speech on our own small servers costs about the same as buying it.** Our own are worth it for privacy, not for the price. Larger processors and graphics cards were not measured, and may change this.
- Above a few hundred people, hundreds of small servers are the wrong shape. Measure one large machine first: `audre bench --threads 4 --concurrency 1,10,50`.
- Exports share the workers but give way to listeners. A person who exports a whole book uses as much as weeks of listening.

Other limits, in the order they are met:

| Limit | When | What to do |
|---|---|---|
| Two people start new speech at the same moment | Already with two | A second worker |
| Disk. Speech is packed without loss, 173 MB an hour down to about 99, measured on 3 minutes of real speech. When the disk fills, it is kept for fewer days | About 175 hours of new speech in a month, on the present server | A private bucket, `AUDRE_S3_*`. At 10 hours each, 100 people need about 100 GB |
| Database connections. Each web or worker process may open 20, and PostgreSQL allows 100 | Five processes | Raise `max_connections` |
| Web server. It makes the small MP3 for each sentence played, 0.14 s of one core for 8 s of sound | About 50 listeners for each core | A second web server behind the proxy |

People hear an MP3 of about 21 MB an hour, so 1,000 people use about 210 GB of traffic a month.

## Not measured

GPU cost, phones, battery and heat.
