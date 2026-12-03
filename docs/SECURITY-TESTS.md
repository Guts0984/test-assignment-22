# Adversarial tests

Real api, Postgres, Redis, MinIO and worker; nothing is mocked. Run with `pnpm services && pnpm test:adv`.
The harness is in `apps/api/test/attacker/`. Paths below are under `apps/api/test/adversarial/` unless they
start with `worker/` (`apps/worker/test/`).

## Attacks

| Attack | Expected | Result | Test file |
| --- | --- | --- | --- |
| Server commits, response lost, phone retries three times | one expense | pass | `exactly-once` |
| App killed while the request is in flight, 20 rounds | nothing lost or doubled | pass | `exactly-once` |
| One mutation sent 10 times in parallel to both api copies, 20 rounds | applied once | pass | `exactly-once` |
| Same key with another payload, or by another user | `IDEMPOTENCY_KEY_REUSED`, nothing written | pass | `exactly-once` |
| Same key raced in two different groups, 20 rounds | one wins | pass | `exactly-once` |
| One invalid item among 49 valid ones, sent twice | 49 applied once, 1 rejected | pass | `exactly-once` |
| 500 offline changes | at most 5 requests, constant SQL statement count | pass | `exactly-once` |
| Double tap and two phones settling one transfer | one payment | pass | `money-sync` |
| Two offline edits, both sync orders | merge, or a shown conflict, same result | pass | `money-sync` |
| Edit against delete, both orders | stays deleted, editor told | pass | `money-sync` |
| Forged version | rejected | pass | `money-sync` |
| Rate service down, then back | pending, then the expense date's rate, once | pass | `money-sync`, `worker/rates` |
| Fractional, zero, negative, huge, string and null amounts | `VALIDATION_FAILED`, no row | pass | `input` |
| Broken JSON, wrong types, oversized body, wrong content type, extra fields | coded 4xx, no internals | pass | `input` |
| SQL text, `__proto__`, bad ids, unknown routes | stored as text or refused | pass | `input` |
| Unexpected server failure | bare `INTERNAL` with a request id | pass | `input` |
| Every protected route without a token, and as a stranger | 401, 404 | pass | `access` |
| Removed member, old invite links, foreign group id | refused at once | pass | `access` |
| Every mutation type against a foreign group through sync | refused, nothing leaks | pass | `sync-access` |
| Server-owned fields, non-member payers | rejected | pass | `sync-access` |
| Socket without a token, foreign group, removal across copies | refused; delivery under 2 s to members only | pass | `realtime` |
| Tampered, unsigned, foreign-key, expired tokens | 401 | pass | `tokens` |
| Refresh token reuse, or use from another device | family revoked | pass | `tokens` |
| Parallel refreshes and a lost refresh response, 20 rounds | still signed in | pass | `tokens` |
| Account probing through login errors | identical answers | pass | `tokens` |
| Secrets in api test logs and in the database | none; hashes only | pass | `tokens` |
| Secrets in api, worker and nginx container logs | none | pass | `scripts/log-leaks.mjs` (`pnpm leaks`) |
| Login flood, spoofed `X-Forwarded-For`, one account from many IPs | 429 with `Retry-After`, others unaffected | pass | `ratelimit` |
| Redis down | auth still limited, authenticated traffic served | pass | `ratelimit` |
| Redis emptied | no expense, history or push lost | pass | `sync-access`, `worker/jobs` |
| Two workers racing, provider failures, worker killed mid-send | one push per device | pass | `worker/push`, `worker/jobs` |
| 4, 5 and 6 events in one window | one push | pass | `worker/push` |
| Queued push for a removed or logged-out device, or a deleted expense | not sent | pass | `worker/push` |
| EXIF, GPS, appended bytes, oversized file, other key or content type | stripped or refused | pass | `worker/receipts` |
| Another group's receipt; removed member asks for a link | refused | pass | `worker/receipts` |
| Upload never attached | swept | pass | `worker/receipts` |
| Malformed invite and expense links on the phone | safe screen | pass | `apps/mobile/src/app/tests/links.test.ts` |
| Lock-out: wrong passwords for someone else's email | the owner still signs in on a known device | pass | `ratelimit` |
| Access token used after logout or refresh reuse | 401 at once | pass | `tokens` |
| Rate dates that never resolve | newer pending expenses still fixed | pass | `money-sync` |
| Dates 0000-01-01, 9999-12-31, 2026-02-30; control characters in a note | `VALIDATION_FAILED` | pass | `input` |
| Oversized body at nginx | JSON `PAYLOAD_TOO_LARGE` | pass | `scripts/smoke.mjs` |
| Login or register with someone else's active device id | `DEVICE_IN_USE`, owner's session untouched | pass | `tokens` |

### Known and accepted

- Register answers `EMAIL_TAKEN`, so it shows that an email exists. The person must be told why sign-up failed; the endpoint is limited per IP and per email. Login and refresh answers stay identical.
- `ID_CONFLICT` shows that a client id exists elsewhere. Any create with a taken id must fail, so this cannot be hidden; ids carry 74 random bits and no API exposes another group's ids, so only an id the caller already has can be confirmed.
- Pushes of one group are combined over a 60 s window (`PUSH_WINDOW_SEC`): the assignment requires five expenses within a minute to arrive as one push, so even a single expense waits for the window.
- The phone registers a random push token, because the assignment replaces APNs/FCM with the `push` stub.
- On Docker Desktop every request reaches nginx from one address (192.168.65.1), so per-IP limits act as one bucket locally. On Linux Docker Engine and in production the real address is used; the tests set `X-Forwarded-For` through the trusted hop.
- A brand-new device of the owner during an active password attack on that email still waits for the window.

Pending: 200 devices from one host without a 429 is measured by `pnpm perf` (block B10); the `adb logcat`
secret search runs with the Maestro flows.

## Mutation check

`pnpm mutation-check` switches each protection off, runs the matching tests and restores the file.

| Protection switched off | Tests that failed |
| --- | --- |
| Group membership guard | 2 |
| Zod validator: amounts must be integers | 1 |
| Idempotency key unique constraint | 1 |
| Per-field version check | 2 |
| Forged version check | 1 |
| Refresh token reuse detection | 3 |
| Push delivery unique constraint | 13 |
| Rate limiter | 4 |
| Known-device exemption from the per-email login limit | 1 |
| Device id takeover guard | 1 |
| Access token revocation check | 1 |
| Least recently tried pending rates first | 1 |

The first run showed two protections no test depended on: the integer rule (the existing fractional case
was already refused because payers did not add up) and the idempotency key constraint (group row locks
hid its absence). Both tests were added after that run.
