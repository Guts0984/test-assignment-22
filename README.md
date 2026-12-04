# Kitty — shared expenses that work offline

An offline-first app for splitting expenses in a group. Each phone keeps its own SQLite replica
of its groups and a durable queue of changes; Postgres on the server is the only source of truth
and the only place that decides order, versions, exchange rates and access. The phone and the
server run one implementation of money math, merging and the sync protocol (`packages/shared`).

```
apps/mobile     Expo (React Native, New Architecture, Hermes), Feature-Sliced Design
apps/api        NestJS: REST + Socket.IO, two copies behind nginx
apps/worker     NestJS + BullMQ: pushes, receipt checks, pending rates, reconciler, cleanup
packages/shared zod schemas, error codes, money, FX, balances, settle-up, sync protocol + engine
packages/db     Prisma schema, migrations, seed, storage client (shared by api and worker)
infra/          nginx, rates and push stubs, emulator profile, Toxiproxy
perf/           pnpm perf: data generator, scenarios, results
.maestro/       e2e flows (iOS and Android)
docs/           BUGS_FOUND.md, SECURITY-TESTS.md, a11y screenshots
```

## Running it

### Server

```sh
cp .env.example .env
docker compose up --build
```

This starts `postgres`, `redis`, `api` ×2, `nginx`, `worker`, `minio`, `rates` and `push`.
Migrations and the seed run by themselves (under an advisory lock, so two api copies never race).
Everything is reached through nginx at <http://localhost:8080>:

| What | Where |
| --- | --- |
| API and Swagger | <http://localhost:8080/docs> |
| Sent pushes (the APNs/FCM stand-in) | <http://localhost:4002> |
| Invite fallback page | `http://localhost:8080/i/<code>` |

Seed logins (password for all: `Kitty-demo-2026!`): `anya@kitty.dev`, `ben@kitty.dev`,
`chen@kitty.dev`, `dana@kitty.dev`, `eli@kitty.dev`. Three groups in UAH, EUR and USD, 100
expenses in three currencies, some with receipts.

Every variable is listed with a comment in `.env.example`. A second checkout on the same machine
sets its own `COMPOSE_PROJECT_NAME` and host ports there.

### App

| Command | What it does |
| --- | --- |
| `pnpm android` | builds and installs the development build on the running emulator or phone |
| `pnpm ios` | the same for the iOS simulator (macOS) |
| `pnpm android:release` / `pnpm ios:release` | release build, the one used for measurements |

The Android emulator profile from the assignment (Pixel 7, API 35, 4 cores, 4 GB) is in
`infra/emulator`: `node infra/emulator/create-avd.mjs` creates it once, `node
infra/emulator/start.mjs` boots it headless with the host GPU. The emulator reaches the server
at `10.0.2.2:8080`. iOS builds and iOS e2e run on the macOS CI runner (no Mac was available).

### Tests

| Command | What runs |
| --- | --- |
| `pnpm verify` | build, typecheck, lint (FSD boundaries, no AsyncStorage), OpenAPI + client regenerated without diff, unit tests, integration and adversarial tests against real Postgres, Redis, MinIO |
| `pnpm test:adv` | the attack suites: a real server, a real network (Toxiproxy), a malicious client |
| `pnpm mutation-check` | switches each protection off, expects its tests to fail, restores it |
| `pnpm stack:loose && pnpm e2e:build:android && pnpm e2e:android` | the Maestro flows on Android |
| `pnpm leaks` | searches api, worker and nginx logs for tokens and passwords |
| `pnpm perf` | the 10 measured processes (below) |

CI (`.github/workflows/ci.yml`) runs all of this on every commit: Linux for everything except
iOS, a macOS runner for the iOS build and Maestro on the simulator.

## pnpm perf

`pnpm stack:loose && pnpm perf` generates its own data (one group of 20 people, 5 000 expenses
in three currencies, 50 receipts; must take ≤ 10 s), builds two release APKs (x86_64 with the
perf probe for the emulator; arm64 plain release for the size), boots the reference emulator,
runs the 10 processes, prints `process, p50, p95, budget, result`, writes
`perf/results/latest.json` and exits non-zero if any budget is missed or could not be measured.

How each number is taken is listed in plan.md (A71). In short: phone timings come from
`KITTY_PERF` lines the app writes to logcat, read with the device clock; UI frames and memory
come from `dumpsys gfxinfo` and `dumpsys meminfo`; bytes and request counts come from the nginx
access log; the server load is a Node client of 200 device sessions. The probe exists only in
perf builds: Metro swaps every `*.perf` module for its `*.noop` sibling elsewhere.

<!-- perf-results -->
### Baseline: the straightforward version (block 10)

Reference AVD (Pixel 7, API 35, x86_64, 4 cores, 4 GB, host GPU), perf release build; Docker
Desktop 4 CPU / 8 GB. Processes 1, 2, 4, 7 and 9 come from the first full run; 0, 3, 5, 6, 8 and 10
were measured again after the runner fixes listed under "Measurement fixes".

| # | Process | p50 | p95 | Budget | Result |
| --- | --- | --- | --- | --- | --- |
| 0 | Data generation (20 people, 5 000 expenses, 50 receipts) | 3.5 s | 3.5 s | ≤ 10 s | pass |
| 1 | Cold start offline: groups with balances | 532 ms | 717 ms | ≤ 1500 ms | pass |
| 2 | Open the big group offline: first screen | 36.9 ms | 105.7 ms | ≤ 300 ms | pass |
| 3 | Scroll 5 000: UI FPS (average) | 59.8 | 59.8 | ≥ 55 fps | pass |
| 3 | Scroll 5 000: JS FPS (average) | 59.7 | 59.7 | ≥ 50 fps | pass |
| 3 | Scroll 5 000: longest blank row | 0 ms | 0 ms | ≤ 100 ms | pass |
| 4 | Add expense: balances and who-pays-whom | 157.4 ms | 208.9 ms | ≤ 50 ms | FAIL |
| 5 | First sync: ready | 35 541 ms | 37 138 ms | ≤ 4000 ms | FAIL |
| 5 | First sync: server response (gzip) | 0.7 MB | 0.7 MB | ≤ 1 MB | pass |
| 5 | First sync: app memory (PSS peak) | 127.4 MB | 128.7 MB | ≤ 250 MB | pass |
| 6 | Catch up 500 offline changes: all sent | 9 225 ms | 11 010 ms | ≤ 5000 ms | FAIL |
| 6 | Catch up: HTTP requests | 3 | 3 | ≤ 5 | pass |
| 6 | Catch up: JS FPS (average) | 57.1 | 56.8 | ≥ 50 fps | pass |
| 7 | Receipt 12 MP: compressed, upload started | 466 ms | 571 ms | ≤ 1000 ms | pass |
| 7 | Receipt: longest frame (UI or JS) | 67 ms | 84 ms | ≤ 100 ms | pass |
| 7 | Receipt: memory above the start | 48.5 MB | 60.6 MB | ≤ 80 MB | pass |
| 8 | Leaks: memory growth over 10 min | 5.6 % | 5.6 % | ≤ 20 % | pass |
| 9 | Size: APK (arm64) | 32.2 MB | 32.2 MB | ≤ 30 MB | FAIL |
| 9 | Size: Hermes bundle | 3.3 MB | 3.3 MB | ≤ 4 MB | pass |
| 10 | Sync server: 200 devices at once (push + pull) | 2 335 ms | 5 808 ms | ≤ 100 ms | FAIL |
| 10 | Sync server: extra SQL statements at 500 vs 1 change | 0 | 0 | ≤ 0 | pass |

Golden vectors on Hermes (release build): 150 groups match the server.

### Measurement fixes before the baseline

- P3: 40 ms swipes do not move the list; the runner now flings (60 ms swipes, 0.6 s apart) and
  starts the upward fling inside the list, not on the fixed header.
- P5, P6: Docker Desktop's full log read stops at its first log file, so nginx's new lines were
  invisible and bytes and requests read 0. The runner reads the log from the end on the Docker
  VM's clock and fails when it finds no matching request instead of reporting 0.
- P8: Maestro's `scrollUntilVisible` sometimes did not move the 20-member form; the perf flows swipe
  explicitly.
- P10: each simulated device sent a cursor for one group only, so every pull re-sent the whole
  5 000-expense group. Devices now hold cursors for all their groups and write to 50 groups of 4.
- P10 also found a real bug: under load nginx reused upstream connections the api was closing and
  answered 503. nginx now drops idle upstream connections (30 s) before the api does (35 s), a test
  ties the two values together, and the 2 000 requests of a run all succeed.

### Optimization journal

One commit per change, each with numbers before and after.

**P5 first sync: 35.5 s → 5.3 s (p50; budget 4 s, still failing).** Found with the perf build's
slow-statement log (`KITTY_PERF sql`, every SQLite call over 4 ms) and the nginx request time: the
server answered in 0.6 s, the phone then ran about a dozen awaited SQLite calls per expense
(~60 000 for 5 000). Changed: a pull is written with set-based statements over `json_each(?)`
(insert the server rows, one read of pending changes, ledger and balances in three statements, one
`UPDATE … FROM`), a constant number whatever its size; pulled records are not read back and parsed
again. Paid with memory: the whole pull is held as JSON strings, PSS peak 128 → 205 MB (budget 250).
A test applies a pull in one batch and one record at a time and requires identical tables; another
counts the statements for 1 and 1 000 expenses. Left: about 3 s of JavaScript (parsing and
validating 0.7 MB of JSON on Hermes), not yet profiled.

**P6 catch-up of 500 offline changes: 9.2 s → 4.5 s p50, 11.0 s → 5.9 s p95 (budget 5 s, p95 still
failing).** Same pattern on the acknowledgment side, found the same way: each answered change cost
about six SQLite calls plus its own re-materialization. Changed: the answers of a batch are settled
with set-based statements (one read of the outbox rows, one delete, one insert each for conflicts and
notices, one batched re-materialization), with the same effect as one by one, purges of revoked
groups included; a test requires identical tables for both. Measured on the same build as the P5
change, which also shortens the pull that ends a catch-up.

**P6 catch-up, second step: 4.5 s → 3.6 s p50, 5.9 s → 4.0 s p95 (budget 5 s, passes; JS 52 fps,
budget 50).** Measured with the phone's own network cut (airplane mode, A78), which also exposed
two app bugs on the way:
- Each local commit rewrote pages with several fsyncs (~25 ms per save, 500 saves while offline).
  The phone's SQLite now runs in WAL mode with `synchronous = NORMAL`. Killing the app loses
  nothing; only an OS crash or power loss can drop the last commits.
- An answer cut off by the network drop hung forever: the 15 s timeout covered the headers but
  not the body, and every later sync joined the hung one. The timeout now covers the body. When
  the OS reports the network back, requests sent before the drop are aborted and the retry
  schedule starts again at 500 ms; it no longer waits out the 15 s step reached while offline.
  Tests: a body that never ends is aborted by the timeout and by the network coming back, and a
  reset schedule retries after 500 ms. Each was checked to fail without its fix.

**P4 add expense → balances and who-pays-whom fresh: 157 → 32–37 ms p50, 209 → 46–61 ms p95
(budget 50 ms; at the edge: one run passed with 46 ms, the next had one of 8 saves at 61 ms).** Found with the perf build's slow-statement log (`KITTY_PERF sql` with device
timestamps) laid over the `balances-update` marks. The write itself was quick; the time went to
what the screen read afterwards:
1. The 6 500-row expense list was read again after every committed write, sync bookkeeping
   included (outbox attempts, push answers): five list reads of ~45 ms after one save.
2. Who-pays-whom ran one `count(*)` over `settlements` per suggested transfer, a full scan of
   ~30 ms each with no index, awaited one after another.
3. Each list read slipped into the gap between two of those awaited statements on the one
   SQLite connection.

Changed:
- The SQLite port notes which tables every committed task wrote. The whole-group lists are read
  again only when one of their tables changed; the small queries first, then the lists, with
  writes during a refresh folded into one more.
- Long list reads go on a background lane that starts only after a macrotask with nothing else
  queued.
- The settlement counts are one grouped query over a new `(group_id, from_user, to_user)` index.
- The list's sort has its own partial index, and the list reads the rate status with
  `json_extract` instead of parsing every row's JSON on the JS thread.

Tests cover each of these: lane order and no lost task when the lane wakes during a short read,
tables announced only for committed writes, and lists left alone for outbox-only writes. Each
test was checked to fail with its protection removed.

**P10 sync server, first step: 5 071 → 1 498 ms p50, 11 534 → 4 077 ms p95 (budget 100 ms, still
failing).** Found by sampling `docker stats` and `pg_stat_activity` during the run: Postgres used
~200 % CPU while each api copy used ~30 %, and sessions mostly waited on `LWLock:BufferMapping` and
`IO:DataFileRead`. `pg_stat_user_tables` then showed 500 million rows read by sequential scans of
`history` and `expenses`, with no index scans. `EXPLAIN ANALYZE` of the pull query: the planner
cannot size `jsonb_to_recordset`, so it joined by scanning the whole table (157 000 rows) on every
pull. Changed: each group's rows are read through its `(group_id, version)` index in a `LATERAL`
subquery, fenced with `OFFSET 0` (19.5 → 1.8 ms for one group). A new test covers what the rewrite
must keep: a new phone gets no tombstones, a synced phone gets only the deletion since its cursor.
Both were checked to fail with the condition removed. Left, measured the same way afterwards: Postgres
now mostly waits on the api ("idle in transaction"), and each api copy runs its ~30 Prisma round
trips per sync on one Node thread; that is the next bottleneck.

**P10 sync server, second step: 3 030 → 1 824 ms p50, 10 483 → 5 292 ms p95 (budget 100 ms, still
failing).** Measured back to back on the same machine state, the old images first (this baseline is
slower than the 1 498 ms after the first step: the laptop was busier). The first step's sampling
left each push at 22 SQL round trips through Prisma while holding the group locks. Changed:
- The sync path runs on plain `pg` with named prepared statements, on the same pool as Prisma,
  keeping the statement counter.
- A push is 5 statements for any batch: BEGIN, the group locks, one read that returns every row the
  batch needs as JSON, one statement whose data-modifying CTEs write all tables and the idempotency
  records, COMMIT. The ledger is written over in place (changed entries updated, gone ones deleted),
  so no key is touched twice in that statement; the deferred balance triggers still check at commit.
- The push reply's snapshot is built from the batch in memory; it is read back only when a rate was
  fixed after the commit or the batch created a group.
- A pull is one statement with no transaction (one statement reads one snapshot), with the JSON
  built by Postgres.
- The push job is enqueued without awaiting Redis on the request path (the reconciler covers a lost
  enqueue); the worker's fan-out is three statements for any number of events instead of several per
  event and device; the Node health checks probe every second while starting, then every 30 s.
The statement-count test now pins 5 statements for 1, 10, 100 and 500 changes; the worker's
grouping-window test was checked to fail with the window condition removed. Left: 200 devices at
once on 4 CPUs still queue on the two api processes and Postgres; 100 ms is not reached on this
machine.

**P4 add expense: 32–37 → 36.6 ms p50, 46–61 → 44.3 ms p95 (budget 50 ms, passes).** Found with the
perf build's slow-statement log: the balances read that ends the measurement waited behind the
sync's SQL and behind the 5 000-row list read on the same SQLite connection. Changed, as one commit:
- Saving an expense asks for a sync after the screen's small queries have read again, not at once
  (a 1 s timer backs it up).
- The closing form's query is dropped before navigating back, so the refresh does not read it.
- The whole-group lists refresh 100 ms after the small queries, so a screen's follow-up reads go
  first. With only the first two changes it was 28.5 ms p50 but 50.8 ms p95: every other save still
  met the list read.
Tests cover the deferred sync (after the refresh, once, and by the timer when no refresh comes) and
the order and delay of the refresh; each was checked to fail with its change removed.

**P9 release APK (arm64): 32.2 MB → 16.3 MB (budget 30 MB).** Found by listing the APK
(`unzip -lv`): the native libraries were stored uncompressed, about 21 MB of the 32. Changed:
`useLegacyPackaging` in expo-build-properties, so the `.so` files are compressed in the APK and
extracted at install. Paid with install-time extraction and a little more space on the device
after install; start-up is not affected (P5 is measured on the same build).

## Sync protocol

**On the phone** (SQLite, `packages/shared/src/sync/local/migrations.ts`): groups, members,
expenses (server copy `server_json` + the local view `data_json`), settlements, a per-expense
ledger of balance effects, materialized balances, history, the outbox, conflicts, notices and
the upload queue. Tokens are not there: the refresh token, device id and push token live in
Keychain/Keystore (expo-secure-store), the access token only in memory.

**Outbox.** Every local change writes the entity, its balance effect and one outbox row in one
SQLite transaction. The outbox row is the mutation itself, with a client-generated UUIDv7 that
is also its idempotency key. The local view is always "server state + outbox replayed on top",
so the screen shows pending changes at once and never waits for the network. A row is deleted
only after the server answered for it; killing the app at any moment leaves it in place, and the
next sync sends it again with the same id.

**Push** (`POST /sync/push`, up to 200 mutations per request from the phone, 500 accepted):
the server checks membership for every group in the batch, looks up already processed ids, locks
the touched groups in id order, decides every mutation in pure code and writes everything with
batched statements, together with each mutation's result in `processed_mutations`, in one
transaction. A replay of a processed id returns the stored result; the same id with a different
payload is `IDEMPOTENCY_KEY_REUSED`. The statement count does not grow with the batch size
(tested with the `x-query-count` header, 1 to 500 changes).

**Versions and the cursor.** Each group has a monotonic version, bumped once per transaction;
every changed row takes the new version, and every expense field records the version and device
that last wrote it. Pull (`POST /sync/pull { cursors: { groupId: version } }`) returns everything
after the phone's cursor: rows, tombstones (deleted rows keep `deleted_at`), new cursors, and
`revokedGroupIds` for groups the person no longer belongs to, which the phone purges together
with their receipt photos.

**When it syncs:** at start, when the app comes to the front, when NetInfo reports a network,
when the socket (re)connects, when the server announces a change on the socket, and after a
local change. Failures retry with backoff (2 s, 5 s, 15 s, 60 s).

## Conflicts

Edits carry the field versions their author saw (`base`). The server compares them per field:

- different fields changed → both edits are kept (merged);
- the same field changed by someone else meanwhile → the edit is not applied; the server returns
  both values and the phone stores a conflict and marks the expense "Conflict: choose a version".
  The person picks "keep mine" (sent as a new edit on top of the current version) or "keep
  theirs". Nothing is resolved silently;
- amount, payers and split depend on each other, so they are accepted or conflicted together;
- an edit to a deleted expense is refused with `EXPENSE_DELETED`: delete wins, and the editor
  gets a notice "your change was not applied: the expense was deleted".

The result is the same whatever order the phones sync in (property tests over both orders, and
the adversarial suite with two simulated devices).

## Money

All amounts are integers in minor units everywhere: Postgres, SQLite, JSON and UI state.
Non-integer amounts are refused at the boundary.

**Splitting** (`packages/shared/src/money/split.ts`): largest remainder. Everyone gets
`floor(amount × weight / total weight)`; the leftover kopecks go one each to the largest
fractional remainders, ties broken by member id ascending. The result does not depend on the
order of the input and always sums to the amount. Equal, shares and exact splits all use it.

**Balances.** Every expense and settlement produces per-member entries that sum to 0. A deferred
constraint trigger in Postgres refuses any transaction that leaves a source or a group unbalanced.
Balances are materialized and updated incrementally (new effect − old effect) on the server and
on the phone, so adding an expense never recomputes the group; a property test checks
incremental = full recompute.

**Who pays whom** (`settle-up.ts`): deterministic greedy. Exact opposite amounts are paired first,
then the largest debtor pays the largest creditor, ties by id. It needs at most n − 1 transfers
for n people with a non-zero balance; the true minimum is NP-hard.

## Exchange rates

Rates come from the `rates` stub (a fixed table by date). They are stored as integers (units of
the base currency per unit × 10⁹) and applied with BigInt and round-half-even, so the base amount
is exact; Hermes runs the same BigInt code (proved by the golden vectors on Hermes in `pnpm
perf`).

The server fixes the rate for the **expense date** the first time it calculates the expense,
stores it on the expense and never changes it. An expense created offline in a foreign currency
is "rate pending" on the phone and in balances until then; when the rate arrives through sync,
its balance effect is applied the same way on every device. If the rates service is down, the
expense stays pending and the worker retries, least recently tried first, so dates that never
resolve cannot starve newer ones. Editing the date or currency makes the rate pending again.

## Background jobs and pushes

Postgres holds everything that matters; Redis only carries work (BullMQ), the socket adapter and
limiter counters. Losing Redis loses nothing: the worker's reconciler rebuilds due work from
Postgres every 5 s (tested by flushing Redis mid-run).

**Pushes.** An expense writes a notification event per recipient in the same transaction. The
worker fans events out into batches per (device, group): the first event opens a batch due in
`PUSH_GROUP_WINDOW_MS` (60 s); later events in that window join it, so five expenses in a minute
arrive as one push. A batch is frozen (`sending`) before the provider call, so a retry after a
crash sends the same content; `(event, device)` is unique, so a job run twice or by two workers
at once sends once. Removing a member or logging out drops their pending batches. The tap opens
the expense, also from a killed app.

**Receipts.** The phone compresses the photo (long edge 1600 px, quality stepped down until
≤ 400 KB; re-encoding drops EXIF and GPS), asks for a presigned POST and uploads in the
background (WorkManager / background URLSession), then attaches the receipt with an ordinary
expense edit. The bucket is private; the worker verifies each upload (JPEG, size, no EXIF/GPS) and
only verified receipts get short-lived download links, after a membership check. Photos are
deleted from the phone once the server has the attachment; uploads never attached are swept.

## State transitions

**Outbox item (phone)**

| From | Event | To |
| --- | --- | --- |
| — | local change committed | queued (row in `outbox`) |
| queued | push sent, no answer (offline, killed app) | queued (same id, sent again later) |
| queued | `applied` | deleted; server copy stored |
| queued | `conflict` | deleted; conflict stored and shown |
| queued | `rejected` (deleted expense, lost access, invalid) | deleted; notice shown |

**Expense on the phone**

| State | Shown as | Leaves when |
| --- | --- | --- |
| pending | "Not sent yet" | its outbox rows are answered |
| synced | normal | a new local edit (→ pending) or a server change (stays synced) |
| conflict | "Conflict: choose a version" | the person picks a version |
| deleted | gone; editor told if they had an edit queued | never (tombstone) |

**FX rate of an expense**

| From | Event | To |
| --- | --- | --- |
| — | expense in the group's currency | not_needed |
| — | foreign currency, server has the rate | fixed (rate of the expense date, never changes) |
| — | foreign currency, rates service down | pending |
| pending | worker gets the rate | fixed |
| fixed | date or currency edited | pending, then fixed again for the new date |

**Push delivery**

| From | Event | To |
| --- | --- | --- |
| — | first event for (device, group) | open, due in 60 s |
| open | more events in the window | open (events join) |
| open | due | sending (content frozen) |
| sending | provider accepted | sent |
| sending | provider failed | sending, retried with backoff up to `PUSH_MAX_ATTEMPTS` |
| open / sending | member removed, device logged out, attempts used up | dropped |

**Refresh token**

| From | Event | To |
| --- | --- | --- |
| — | sign-in | active (new family) |
| active | refresh | rotated; a new active token in the same family |
| rotated | reused within the grace window (parallel refreshes of one app) | the same successor is returned |
| rotated | reused later, or from another device | the whole family revoked; access tokens of that device stop at once |
| active | logout | revoked; push token removed; access tokens stop at once |

## Decisions

Every decision on a point the assignment leaves open is recorded in plan.md → "Assumptions and
decisions" (A1–A74) and every conflict with CLAUDE.md in plan.md → "Deviations". The ones that
shape behaviour most:

- **op-sqlite** for SQLite; **TanStack Query** caches local reads, refreshed by database change
  events; screens never call the network.
- **Socket.IO** over websocket only, with the Redis adapter, behind nginx with two api copies.
- **Refresh tokens** rotate; a reused one revokes the family, except within a short grace window
  in which parallel refreshes from one app get the same successor, so they don't log the person
  out.
- **Login limits** are per IP and per account+IP; the account-wide limit never applies to a
  device that has signed in to that account before, so nobody can lock the owner out.
- **Device ids** belong to one signed-in account at a time; signing in with someone else's live
  device id is refused (`DEVICE_IN_USE`), and the phone becomes a new device.
- **Dates** of new expenses must be 2000–2099; notes may contain line breaks.
- **Rate limits** are env variables; e2e, perf and acceptance use `infra/compose.loose-limits.yml`.
  Behind Docker Desktop every client has one IP (192.168.65.1), so per-IP limits act as one
  bucket locally; a real server sees real addresses.
- **iOS** is built and tested on the macOS CI runner only, with the server stack run natively
  there (GitHub macOS runners have no Docker).

Known trade-offs that were kept on purpose, with reasons, are in
`docs/SECURITY-TESTS.md` → "Known and accepted". Bugs the tests found are in `docs/BUGS_FOUND.md`.
