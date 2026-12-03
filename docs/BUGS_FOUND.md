# Bugs found by tests

Real defects that a test or smoke run caught. Each fix keeps the check that found it.

| # | Block | Bug | Found by | Fix |
|---|-------|-----|----------|-----|
| 1 | B4 | nginx answered 502 after the api containers were recreated: a failed address stayed marked down | `pnpm smoke` | `max_fails=0` on the re-resolving upstream |
| 2 | B5 | The api could not boot: a `.transform` in the expense schema cannot be expressed in OpenAPI | `apps/api/test/adversarial/exactly-once.adv.test.ts` | sort with `.overwrite`, which keeps the schema representable |
| 3 | B7 | The phone deadlocked on its first token refresh: the refresh request waited for an access token, which waited for that refresh | `apps/mobile/src/app/tests/session.test.ts` | token endpoints are sent without an access token |
| 4 | B7 | The release APK crashed on launch: R8 removed the WorkManager database constructor | first emulator run of the release build | keep rule shipped with the upload module |
| 5 | B7 | A newly added expense was invisible: FlashList 2 pins the visible row by default, so the new top row landed above the screen | Maestro offline run on the emulator | `maintainVisibleContentPosition` disabled on the expense list |
| 6 | B9 | Receipts never attached on a real phone: the native `enqueue` returned WorkManager's state object, so the call rejected after scheduling and the photo was re-signed and re-sent every 3 s. A blanket `catch` hid it | Maestro flow 2 (second phone has no receipt) | the Kotlin functions return `Unit`; failed upload steps are logged |
| 7 | review | Anyone could lock an account out by sending 5 wrong passwords per window: the per-email login limit applied to the owner too | `ratelimit.adv.test.ts` "never locks the owner out of a device they have signed in on" | the per-email limits skip a device that has already signed in to that account |
| 8 | review | A logged-out or revoked device kept working for up to the access-token lifetime | `tokens.adv.test.ts` "stops access tokens at once on logout and on family revocation" | access tokens carry their issue time; logout, reuse and device switch record a revocation time in Redis that the guard checks |
| 9 | review | Rate fixing ran one SELECT, one HTTP call and one INSERT per date, and one failing date stopped the rest | `exactly-once.adv.test.ts` "runs the same statements however many rate dates a batch needs" | one cached read, concurrent lookups, one insert, one re-read |
| 10 | review | Rows whose rate can never be found sorted first forever and starved newer pending expenses | `money-sync.adv.test.ts` "lets rows that can never be fixed starve nobody" | `rate_tried_at`: the least recently tried rows go first |
| 11 | review | Offline logout kept showing pushes until the server heard about it | `apps/mobile/src/app/tests/session.test.ts` | the phone unregisters from the push service itself on logout |
| 12 | review | The receipt photo was deleted as soon as the attachment was queued; if the server swept the upload first, the receipt was lost | `apps/mobile/src/app/tests/sync.test.tsx` "uploads again when the server swept the photo…" | the photo stays (`attached`) until the change leaves the outbox, and is uploaded again if the server no longer has it |
| 13 | review | nginx answered 413 and 400 with HTML, not the shared error shape | `pnpm smoke` | JSON `error_page` handlers in nginx |
| 14 | review | Notes could not contain line breaks, and dates like 0000-01-01 or 9999-12-31 were accepted | `input.adv.test.ts` | multiline note schema; dates limited to 2000-01-01..2099-12-31 |
| 15 | review | The attack helpers read the Toxiproxy port before `.env` was loaded | review | read on use |
| 16 | review | Anyone who knew a device id could end its owner's session by signing in with it | `tokens.adv.test.ts` "will not let another account take over a device id that is in use" | an id another account is signed in on is refused with `DEVICE_IN_USE`; the phone then becomes a new device |
| 17 | review | Rejected sync items gave no field | `input.adv.test.ts` date cases | results carry up to 5 `details` (path, issue) |
| 18 | review | The narrower date rule would have made pull fail for groups holding an old out-of-range date | review | the range applies only to new input (push and the form); stored dates are read as any ISO date |
| 19 | review | The login limiter queried the database even for a source that was already blocked | review | the known-device check runs only after every other bucket allowed the request |
| 20 | `pnpm perf` process 10 | Under load nginx sent requests on upstream keep-alive connections the api was closing (Node closes idle sockets after 5 s, nginx kept them 60 s): 2 of 2 000 syncs got 503 | `perf` P10, `http-server.spec.ts` | nginx `keepalive_timeout 30s` in the upstream, the api keeps idle connections 35 s; the spec fails if nginx outlasts the api; P10 runs with 0 failures |
