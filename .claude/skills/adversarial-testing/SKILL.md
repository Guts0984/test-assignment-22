# Adversarial testing

Find bugs, don't confirm the happy path. Every test must be able to fail. A few sharp tests beat many shallow ones.

## Setup

- Use real Postgres, Redis, MinIO and the stubs. Never mock the db, Redis, BullMQ or S3.
- By default, run against a real api on an ephemeral port plus real worker processes. Use the full stack (nginx, 2 api copies, 2 workers) only for multi-copy, client-IP, socket and push exactly-once tests.
- Put the harness in `apps/api/test/attacker/`, as plain functions:
  - `client({ ip, auth })`: real HTTP. Give it a distinct source IP with `localAddress: '127.0.0.N'`.
  - `device({ user })`: a simulated phone running the real sync engine from `packages/shared` on a SQLite store. It has `offline()`, `online()`, `kill()` (drops memory and keeps the persisted outbox) and `sync()`.
  - `net`: Toxiproxy. Use it to drop a response after the server has committed, add latency and reset connections.
  - `burst({ n, fn })`: truly parallel requests released by a start barrier.
  - `socket({ auth, apiCopy })`, `worker.kill9(i)`/`restart(i)`, `redis.flushAll()`, `push.sent()`, `clock` (no real sleeps).
  - `assertMoney(groupId)`: every expense's shares sum to its amount, the group's balances sum to 0, the stored balances equal a full recompute, and every amount is an integer.
- End every write-path test with `assertMoney`. Run race tests in a loop of about 20 iterations.

## Exactly once (most important)

- **Lost response:** the server commits, the proxy drops the response, and the client retries 3×. Expect one expense and the same response each time.
- **Kill mid-send:** call `device.kill()` between send and ack, then restart and sync. Expect one expense and nothing lost.
- **Parallel duplicate:** send the same mutation 10× to both api copies. Expect one row. The same key with a different payload returns an error code and writes nothing.
- **Bad item in a batch:** one invalid mutation among 50. The valid ones are applied once and the invalid one is rejected with a code. A retry doesn't double anything.
- **Settle-up:** a double tap, and two phones settling the same transfer at once. Expect one payment.
- **Catch-up:** 500 offline changes. Expect at most 5 requests, each change applied once, and a SQL query count that doesn't grow with batch size.

## Conflicts

- Two offline devices edit different fields: the edits merge and both appear in history.
- They edit the same field: the conflict reaches the person and nothing is overwritten silently. Sync order A→B and B→A must give an identical final state on both devices.
- One device edits while the other deletes: the expense stays deleted, and the editor gets a "deleted" code.
- A forged or stale version is rejected.

## Money and FX

- Property tests over thousands of cases: shares sum exactly, balances sum to 0, and every split mode works. Include 1 kopeck among 3 people, the maximum amount, zero-share members and a shuffled participant order (the leftover kopeck doesn't move).
- Amounts that are negative, zero, fractional (`100.5`), `NaN`, strings or above the maximum are rejected.
- An offline expense dated D that syncs on D+1 uses D's rate. A repeat sync, or a later change in the stub, doesn't move it. A missing rate leaves the expense pending, and balances settle once the rate arrives.

## Access

- **Route sweep:** iterate the Nest route table. Every protected route returns 401 without a token and 403/404 for a non-member.
- **IDOR:** try another group's expense, receipt, member or invite by id and through sync (a push into a foreign group, a pull for it). Each is refused, and no data leaks in the error.
- **Removed member:** gets 403 at once. Their next pull purges the group. Their socket is dropped from the room on both copies. They get no pushes, even from jobs queued before the removal. No new presigned URLs are issued, and old ones expire.
- **Mass assignment:** `groupId`, `createdBy`, `version`, `rate`, or a payer or participant who isn't a member, sent in a body. Each is rejected or ignored.

## Tokens and logs

- A tampered token, `alg: none`, an expired token and a wrong secret all get 401.
- Reusing a rotated refresh token revokes the whole family. The agreed parallel-refresh case doesn't log the person out.
- After logout the device gets zero pushes.
- After a login + sync run, grep the api, worker and nginx logs and `adb logcat` for tokens and passwords. Expect none.

## Rate limiter

- Flood login from IP X: X gets 429 with `Retry-After`, while Y and Z keep getting 2xx.
- A spoofed `X-Forwarded-For` neither bypasses X's limit nor blocks the victim.
- The limit is shared across both api copies, and N parallel requests can't exceed it.
- With the perf profile, 200 devices from one host sync with no 429.

## Receipts

- Another group's receipt, by id or by URL, is refused.
- An upload that bypasses the app with a non-image, a file over 400 KB or EXIF/GPS data is rejected or stripped. Check the stored object.
- A presigned URL used for a different key or content type fails. A retried attach creates one receipt.
- An upload that is never attached gets swept. After the suite, the bucket and the app's cache dir contain no leftovers.

## Jobs, pushes, Redis

- Two workers plus job retries give one push per device per event. Count them in the push stub.
- Grouping: test 4, 5 and 6 events, and the edges of the window, using the clock.
- `kill -9` a worker mid-send, then restart it: the push is delivered exactly once.
- `FLUSHALL` with jobs pending: the reconciler rebuilds them from Postgres, each fires once and no data is lost.
- Sockets: an unauthenticated connection is rejected and a foreign room can't be joined. An expense created through copy B reaches a socket on copy A in under 2 s.

## Input

- One table-driven test per endpoint group: malformed JSON, an oversized body (413), the wrong content type, `__proto__`, unknown fields, a huge batch, a bad currency or date, and an SQL-injection string.
- Every error matches the shared schema with a stable code and is declared in OpenAPI. Never a bare 500, a stack trace or SQL.
- Mobile (Jest): malformed invite, expense and push deep links lead to a safe screen.

## Rules

- Assert the status, the body and the db side effects, and check that other users and groups are unaffected.
- Poll with a timeout. Each test creates its own data.
- **Mutation check:** once the tests are green, disable each of these in turn: the membership guard, one zod validator, the idempotency unique constraint, the version check, refresh reuse detection, the push delivery constraint and the rate limiter. The matching tests must fail. Then restore the code.
- When a test finds a bug, keep the test, fix the code and add a row to `docs/BUGS_FOUND.md`.

## Report

Write `docs/SECURITY-TESTS.md`: a table of attack | expected | result | test file, followed by the mutation-check results.
