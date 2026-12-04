# plan.md: Kitty, an offline-first shared-expenses app

Status: **Phase 0 done. Waiting for approval.** No code, scaffold or commits exist yet.
Sources of truth, highest first: `ASSIGNMENT.md` (Russian), then this approved plan, then `CLAUDE.md`, then defaults.
Working name: **Kitty** (a shared pot). It is an original name and look, not modeled on any existing product. App id `dev.kitty.app`, URL scheme `kitty://`.

---

## 0. Dev machine probe (2026-12-03)

| Item | Found | Action |
| --- | --- | --- |
| OS | Fedora 44 KDE, x86_64, 8 host cores, 19 GB RAM, 114 GB free | none |
| Docker | Docker Desktop 29.10.1, context `desktop-linux`, `NCPU=4`, `MemTotal=8 294 125 568` (7.7 GiB, the "8 GB" setting), Compose v5.8.1 | OK, matches the assignment's server perf setup. Nothing to change. |
| Node / pnpm | Node 24.18.0 (fnm), pnpm 12.6.0, corepack 0.35 | OK. RN 0.88 accepts Node ≥ 24.3. Pin `packageManager: pnpm@12.6.0`. |
| Java | system OpenJDK 25: too new for the RN/AGP 9.2 toolchain | **Installed** Temurin JDK 17.0.21.1 to `~/.local/jdks/jdk-17.0.21.1+2` (no root) |
| Android SDK | absent | **Installed** to `~/Android/Sdk`: cmdline-tools 24.0 (`latest`), platform-tools 37.0.3, emulator, `platforms;android-37.0` (RN 0.88 compileSdk 37), `build-tools;37.0.0`, `system-images;android-35;google_apis;x86_64`. Licenses accepted. Gradle downloads the NDK on the first build. |
| KVM | `/dev/kvm` is `crw-rw-rw-` (the user is not in group `kvm`, but the device is world-rw); `emulator -accel-check`: "KVM (version 12) is installed and usable" | OK. `usermod` is not needed. |
| AVD boot | Probe AVD `pixel_7`, API 35 google_apis x86_64, `hw.cpu.ncore=4`, `hw.ramSize=4096`, headless. `-gpu swiftshader_indirect` **segfaults** during setup. `-gpu guest` **boots in 24 s**; the guest reports `sdk=35`, `nproc=4`, `MemTotal 4 013 928 kB`. | The repo profile uses `-gpu guest`. I deleted the probe AVD; `infra/emulator` recreates the real one. |
| Maestro | absent | **Installed** Maestro CLI 2.13.0 to `~/.maestro/maestro/bin` |
| Host ports in use | 53, 631, 1716, 5037 (adb), 5355, **7070**, plus ephemeral ports | Compose publishes only 8080 (nginx; MinIO is reached through it, see A24), 5432 and 6379 (tests), 4001/4002 (stubs; the push page), 18080/8474 (Toxiproxy, `e2e` profile only). Each is an env variable. |
| Planned in Phase 1 (no root) | `act` (runs the GitHub Actions Linux jobs locally), `actionlint`, Flashlight CLI | Downloaded as binaries into `~/.local/bin` in block 1 / block 10 |

**For the user (optional, for convenience):** add these to `~/.bashrc` so your own shells find the tools. The repo scripts locate them without this:

```bash
export JAVA_HOME="$HOME/.local/jdks/jdk-17.0.21.1+2"
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$HOME/.maestro/maestro/bin:$PATH"
```

### What runs where

| Runs on this laptop | Runs only in CI (GitHub Actions) or on a reviewer's Mac |
| --- | --- |
| `docker compose up --build` (full server stack on Docker Desktop 4 CPU / 8 GB), every server unit, integration and adversarial test, server perf #10 | iOS dev build (`pnpm ios`), iOS release build, Maestro iOS flows: `macos-latest` runner, job `ios` |
| Android dev and release builds, Maestro Android flows (two emulators for the two-phone flows), `pnpm perf` #1–#9 on the reference AVD | `docker compose up --build` **on macOS**: GitHub macOS runners have no Docker, so this stays _pending: reviewer's Mac — `cp .env.example .env && docker compose up --build && pnpm smoke`_. The compose file avoids anything Linux-specific (no source bind mounts, no host networking). |
| Jest (mobile, including iOS-only code paths with `Platform.OS` mocked), Vitest, lint, typecheck, OpenAPI diff, `act` runs of the Linux CI jobs | Actual GitHub runs of every job: I never push, so GitHub CI first runs when the user pushes. Locally, `act` runs the Linux jobs and `actionlint` checks the workflow. |

---

## 1. Requirements matrix

Block numbers refer to §8. Test paths are planned; they are created in the block that implements the row. Abbreviations: `sh/` = `packages/shared/src`, `api/` = `apps/api`, `wk/` = `apps/worker`, `mob/` = `apps/mobile`, `adv/` = `apps/api/test/adversarial`, `int/` = `apps/api/test/integration`, `.maestro/` = `.maestro/flows`.

### 1.1 Goals and process (intro of ASSIGNMENT)

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| G1 | The app works without a network | B7, B8 | `mob/src/app/boot/boot-offline.test.tsx`; `.maestro/02-offline-three-expenses.yaml`; perf #1, #2 |
| G2 | Money matches to the kopeck on all devices | B2 | `sh/money/*.property.test.ts`, golden vectors checked in `sh/`, `api/`, `mob/` |
| G3 | Every action is delivered exactly once | B5 | `adv/exactly-once.adv.test.ts` |
| G4 | Phone speed measured before and after optimization | B10, B11 | `pnpm perf` output committed in `perf/results/*.json`; README journal |
| G5 | Ambiguities are decided and recorded in the README | B12 | §3 of this plan → README "Decisions"; `scripts/check-readme.mjs` checks every A-id appears |
| G6 | Commit history follows the work stages; CI on every commit | all | `.github/workflows/ci.yml` from B1; `git log` matches §8 |

### 1.2 Stack

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| ST1 | Mobile: React Native, TS strict, New Architecture, Hermes; Expo **development build only** (no Expo Go) | B1, B7 | `mob/app.config.ts` (`newArchEnabled`, `jsEngine: hermes`); `expo-dev-client`; `scripts/check-native-config.mjs` in CI asserts `newArchEnabled=true`, `hermesEnabled=true` in `android/gradle.properties` after prebuild |
| ST2 | Navigation: expo-router; TanStack Query; RHF + Zod; Reanimated; FlashList | B7, B8 | deps + feature tests (`features/*/**.test.tsx`) |
| ST3 | Local DB SQLite (op-sqlite chosen, see A11) | B7 | `mob/src/shared/db/*.test.ts` (migrations on node:sqlite adapter), Maestro offline flows on device |
| ST4 | Tokens in Keychain/Keystore (expo-secure-store) | B7 | `mob/src/shared/secure-store/*.test.ts`; lint ban on AsyncStorage; A12 log grep |
| ST5 | API client **generated from OpenAPI** | B4 | `pnpm openapi:gen` + CI `git diff --exit-code` |
| ST6 | API: NestJS, REST + OpenAPI (`@nestjs/swagger`), Socket.IO; **two copies behind nginx** in compose | B4, B5 | `docker-compose.yml` `api` with 2 replicas, `infra/nginx`; `adv/realtime.adv.test.ts` |
| ST7 | Worker: NestJS + BullMQ for pushes, receipts, rate recompute | B6 | `wk/src/modules/*` + tests |
| ST8 | PostgreSQL 16 + Prisma; raw SQL for locks and constraints; Postgres is the source of truth | B3 | `api/prisma/schema.prisma`, raw SQL migrations; `adv/sync-access.adv.test.ts` |
| ST9 | Redis 7: BullMQ, Socket.IO adapter, limits; losing Redis keeps data correct | B4–B6 | `adv/sync-access.adv.test.ts` (FLUSHALL + restart Redis mid-run) |
| ST10 | `packages/shared`: Zod schemas, splitting, balances, sync protocol | B2 | `sh/**` tests; `mob` and `api` import only from it |
| ST11 | MinIO for receipt photos | B6 | `wk/test/receipts.adv.test.ts` |
| ST12 | Stubs: `rates` (fixed table by date, no external API); `push` (records sends, shows them on a page) | B1, B6 | `infra/stubs/rates/test/*.test.ts`, `infra/stubs/push/test/*.test.ts`; `GET push:4002/` HTML page |
| ST13 | Tests: Jest + RNTL (mobile); Vitest on real Postgres + Redis (server); Maestro e2e on iOS sim + Android emu | B1–B9 | CI jobs `unit`, `integration`, `adversarial`, `e2e-android`, `ios` |

### 1.3 Scenarios

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| S1 | Register by email, sign in; sign-in persists across launches | B4, B7 | `int/auth.int.test.ts`; `mob/src/features/sign-in/*.test.tsx`; `mob/src/app/boot/session-restore.test.ts`; `.maestro/01-invite-cold.yaml` (relaunch keeps session) |
| S2a | Create a group with a base currency | B4, B8 | `int/groups.int.test.ts`; `mob/src/features/create-group/*.test.tsx` |
| S2b | Invite by link; the link opens the app straight on the invite **even when the app was closed** | B4, B7 | `mob/src/app/deep-links/parse.test.ts`; `.maestro/01-invite-cold.yaml` |
| S2c | If the app isn't installed, a fallback page opens | B4 | `int/invite-page.int.test.ts` (`GET /i/:code` returns HTML with store/install text and `kitty://invite/<code>` intent link; no code echo for invalid codes) |
| S3 | Add an expense: amount, currency, payer(s) one or many, split equal / shares / exact / subset, category, date, receipt photo | B2, B5, B8 | `sh/money/split.property.test.ts`; `mob/src/features/add-expense/*.test.tsx` (each mode); `adv/exactly-once.adv.test.ts`; `.maestro/04-split-settle.yaml` |
| S4 | Edit and delete expenses; group history shows who changed what | B5, B8 | `adv/money-sync.adv.test.ts` (append-only, old/new values); `mob/src/widgets/history/*.test.tsx` |
| S5 | Balances (I owe / owed to me) and a simplified "who pays whom" list with as few transfers as possible | B2, B8 | `sh/money/settle-up.property.test.ts`; `.maestro/04-split-settle.yaml` |
| S6 | Record a settlement ("I paid Anya ₴1,200.00") | B5, B8 | `adv/money-sync.adv.test.ts`; `.maestro/04-split-settle.yaml` |
| S7 | Push when an expense involving me is added: "Anya added "Dinner" — your share ₴450.00"; tap opens that expense | B6, B8 | `wk/src/modules/push/domain/text.spec.ts`; `wk/test/push.adv.test.ts`; `.maestro/05-push-cold.yaml` |
| S8 | Everything works offline; changes leave on their own when the network returns | B7, B8 | `mob/src/shared/sync/auto-sync.test.ts` (NetInfo up → flush); `.maestro/02-offline-three-expenses.yaml` |

### 1.4 Rules table

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| R1a | Money is whole minor units only, no float anywhere | B2–B5 | lint rule `no-float-money` (bans `parseFloat`/`toFixed`/`/ 100` in money modules); `sh/money/amount.test.ts` (rejects `100.5`, `NaN`, strings); `adv/input.adv.test.ts` |
| R1b | Shares sum exactly to the amount; ₴100/3 → 33.34 + 33.33 + 33.33; the extra kopeck goes by one rule identical on every device | B2 | `sh/money/split.property.test.ts` (sum, order-independence by shuffling participants); golden vectors in `mob` Jest and `api` Vitest |
| R1c | The sum of all group balances is always 0 | B2, B3 | property test + deferred constraint trigger + `assertMoney` after every write-path test |
| R2a | A foreign-currency expense converts to base at the rate **on the expense date** | B2, B5 | `sh/fx/convert.test.ts`; `adv/money-sync.adv.test.ts` |
| R2b | The rate is fixed on first calculation and never changes | B5, B6 | `adv/money-sync.adv.test.ts` (repeat sync; stub table changed → unchanged) |
| R2c | An offline-added expense is marked "rate pending"; balances recompute when the rate arrives | B5, B6, B8 | `mob/src/entities/expense/rate-pending.test.ts`; `adv/money-sync.adv.test.ts` (rates stub down → pending → up → fixed, balances updated, `assertMoney`) |
| R3a | Create, edit, delete, settlements and balances work offline | B7, B8 | `mob/src/features/*/offline.test.tsx`; `.maestro/02-offline-three-expenses.yaml` |
| R3b | The app opens and shows data offline, including after a restart | B7 | `mob/src/app/boot/boot-offline.test.tsx`; `.maestro/02-…` (kill + relaunch offline); perf #1 |
| R4a | Changes are sent in batches | B5, B7 | `sh/sync/engine.test.ts` (batch size); `adv/exactly-once.adv.test.ts` (500 changes ≤ 5 requests) |
| R4b | A retry after a dropped connection, including when the server saved but the response was lost, creates no duplicates | B5 | `adv/exactly-once.adv.test.ts` (Toxiproxy drops the response after commit, retry ×3) |
| R4c | Killing the app mid-send loses nothing and doubles nothing | B5, B7 | `adv/exactly-once.adv.test.ts` (`device.kill()` between send and ack); `.maestro/02-…` |
| R5a | Two offline devices edit one expense; different fields merge automatically | B2, B5 | `sh/sync/merge.property.test.ts`; `adv/money-sync.adv.test.ts` |
| R5b | Same-field edits are never silently lost: the second person sees a screen with both versions and chooses | B5, B8 | `adv/money-sync.adv.test.ts`; `mob/src/widgets/conflict-view/*.test.tsx`; `.maestro/03-conflict.yaml` |
| R5c | Editing a deleted expense doesn't bring it back; the editor sees it was deleted | B5, B8 | `adv/money-sync.adv.test.ts` (`EXPENSE_DELETED`); `mob/src/features/edit-expense/deleted-notice.test.tsx` |
| R6 | With network, an expense added on another phone appears without refreshing in **≤ 2 s** | B5, B7 | `adv/realtime.adv.test.ts` (created via copy B, socket on copy A, pull done, measured < 2 s, 20 iterations); Maestro `.maestro/02-…` second-phone assertion with `timeout: 2000` |
| R7a | A removed member loses access immediately: the server refuses | B4, B5 | `adv/access.adv.test.ts` |
| R7b | On the next sync the group's data is wiped from their phone | B5, B7 | `sh/sync/engine.test.ts` (revocation → purge); `mob/src/shared/db/purge.test.ts`; `adv/access.adv.test.ts` (device sim has 0 rows) |
| R7c | No pushes for that group reach them | B6 | `wk/test/push.adv.test.ts` (job queued before removal → dropped) |
| R7d | An expense link shows "no access" | B8 | `mob/src/pages/expense/no-access.test.tsx`; part of `.maestro/05-push-cold.yaml` negative step |
| R8a | One push per event per participant device, exactly once | B6 | `wk/test/push.adv.test.ts`, `wk/test/jobs.adv.test.ts` (2 workers, retries, kill -9) |
| R8b | Five expenses within a minute in one group arrive as one push | B6 | `wk/test/push.adv.test.ts` (4, 5, 6 events; window edges with the fake clock) |
| R8c | After logout, no pushes reach that device | B4, B6 | `adv/tokens.adv.test.ts` (logout → event → stub count 0) |
| R8d | Tapping opens the right screen, including from a killed app | B7, B8 | `mob/src/app/push/handle-response.test.ts`; `.maestro/05-push-cold.yaml` |
| R9a | The photo is compressed on the phone to ≤ 400 KB, without EXIF and GPS | B8 | `mob/src/features/attach-receipt/compress.test.ts` (pure loop logic); device check in perf #7 harness (pulls the output file and parses it with `exif-parse` in Node); worker verifies again |
| R9b | The upload runs in the background and survives backgrounding and app kill | B8 | `mob/modules/background-upload` (native: WorkManager / URLSession background); `.maestro/02-…` (kill after the receipt is queued → it arrives); `mob/src/features/attach-receipt/queue.test.ts` |
| R9c | Another group's receipt can't be opened by link | B6 | `wk/test/receipts.adv.test.ts` |
| R10a | Short access token; rotating refresh; reusing an old refresh revokes the whole chain | B4 | `adv/tokens.adv.test.ts` |
| R10b | Tokens are not in AsyncStorage and never in logs | B4, B7, B9 | lint ban; `scripts/log-leaks.mjs` (`pnpm leaks`, grep api/worker/nginx container logs); `scripts/grep-logcat.mjs` in the e2e job |

### 1.5 Seed

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| SEED | Small seed: 5 users, 3 groups, 100 expenses in three currencies, some with receipts; logins in the README | B3 (data), B6 (receipt objects) | `int/seed.int.test.ts` (counts, currencies = {UAH, USD, EUR}, receipts ≥ 10 and their objects exist in MinIO, `assertMoney` on every group, idempotent re-run); README "Demo logins" |

### 1.6 Invariants

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| INV1 | Money adds up: property test on thousands of random expenses; shares = amount, balances = 0, phone = server to the kopeck | B2 | `sh/money/*.property.test.ts` (fast-check, ≥ 5 000 runs), `sh/golden/vectors.json` generated by `sh/golden/generate.ts`, checked by `api/test/golden.test.ts` (Vitest/Node) and `mob/src/shared/golden.test.ts` (Jest), and on Hermes in the release build: the perf build has a `--golden` launch arg that runs the vectors and logs `GOLDEN_OK n` to logcat, checked by `perf/golden-hermes.mjs` |
| INV2 | Exactly once: offline create, kill mid-send, lost response, retried ×3 → one expense. Double "Settle up" tap and settling from two phones at once → one payment | B5 | `adv/exactly-once.adv.test.ts`, `adv/money-sync.adv.test.ts` (20 iterations each) |
| INV3 | A conflict loses no data: two offline phones edit one expense, both come online in any order → the same result on both, same-field edits shown to the person, a deleted expense stays deleted | B5 | `adv/money-sync.adv.test.ts` (orders A→B and B→A; final snapshots deep-equal); `sh/sync/merge.property.test.ts` |
| INV4 | The rate doesn't drift: an offline foreign-currency expense gets its date's rate, not the sync day's; a repeat sync doesn't change it | B5 | `adv/money-sync.adv.test.ts` (injectable clock: created D, synced D+1) |
| INV5 | Access: a removed member gets no expense, receipt, push or socket event of that group, and its data disappears from their phone | B5, B6 | `adv/access.adv.test.ts` + `wk/test/push.adv.test.ts` + `adv/realtime.adv.test.ts` (removed socket gets nothing, on both copies) |
| INV6 | Pushes: with job retries and two `worker` copies, an event yields exactly one push per device; after logout, none | B6 | `wk/test/push.adv.test.ts`, `wk/test/jobs.adv.test.ts` |
| INV7 | Permissions on the server: another group's group, expense or receipt can't be read or changed by id or through sync. Bad input → a clear coded error, the same format on every endpoint, described in OpenAPI; never "Internal server error" | B4, B5, B9 | `adv/access.adv.test.ts` (route sweep, IDOR), `adv/input.adv.test.ts` (table-driven, every route), `api/test/openapi-errors.test.ts` (every operation declares `ErrorResponse` for 4xx) |

### 1.7 Performance (all measured by `pnpm perf`)

| ID | Process / condition | Budget | Block | Proof |
| --- | --- | --- | --- | --- |
| PG | `pnpm perf` generates its own data: 1 group × 20 people, 5 000 expenses in 3 currencies, 50 receipts | generation ≤ 10 s | B10 | `perf/datagen.ts` timing printed as row 0; non-zero exit if > 10 s |
| P1 | Cold start: app killed, offline, 5 000 expenses already on the phone | group list with balances on screen < 1.5 s | B10/B11 | `perf/scenarios/p1-cold-start` (`am start -W` + an `perf:ready` logcat mark; 10 runs) |
| P2 | Open the big group, offline | first screen < 300 ms; data from local DB | B10/B11 | `p2-open-group` (tap→`perf:group-ready` logcat; asserts 0 HTTP requests via a Toxiproxy counter) |
| P3 | Fast scroll 5 000 to the end and back | UI ≥ 55 FPS, JS ≥ 50 FPS avg; no blank cells > 100 ms | B10/B11 | `p3-scroll` (Flashlight UI FPS; in-app JS frame counter; FlashList `onBlankArea` log) |
| P4 | Add an expense in a 5 000 group | balances and "who pays whom" updated < 50 ms after save, no full recompute; equals full recompute | B10/B11 | `p4-add-expense` (logcat `perf:balances-updated`); `sh/money/incremental.property.test.ts` |
| P5 | First sync: new install, sign-in, 5 000 group | done < 4 s; server response ≤ 1 MB gzip; app memory ≤ 250 MB | B10/B11 | `p5-first-sync` (logcat marks; bytes counted at Toxiproxy; `dumpsys meminfo` PSS peak) |
| P6 | Catch up after offline: 500 changes | all sent < 5 s, ≤ 5 HTTP requests, UI doesn't freeze (JS ≥ 50 FPS) | B10/B11 | `p6-catchup` (request count from Toxiproxy/nginx log, JS FPS) |
| P7 | Receipt photo, 12 MP | compression + upload start < 1 s; no frame > 100 ms; peak memory + ≤ 80 MB | B10/B11 | `p7-receipt` (12 MP fixture pushed to the device; `gfxinfo framestats`; meminfo sampling) |
| P8 | Leaks: 10 min of Maestro loop (open group, add expense, back) | memory grows ≤ 20 % | B10/B11 | `p8-leak` (PSS every 10 s; compares the minute-1 median with the minute-10 median) |
| P9 | Size: release build | APK (arm64) ≤ 30 MB, Hermes bundle ≤ 4 MB | B10/B11 | `p9-size` (arm64 ABI split APK size; `index.android.bundle` size) |
| P10 | Sync server: 200 devices sync at once through both `api` copies | p95 < 100 ms; SQL queries per sync constant in the change count | B10/B11 | `p10-server` (Node load generator → nginx; per-request query count via the `QUERY_COUNTER` env-gated header; regression check over 1/10/100/500 changes) |
| PT | `pnpm perf` runs all 10 (Maestro for scenarios, Flashlight or `adb` for FPS and memory); prints process, p50, p95, budget, result; non-zero exit if any budget fails |  | B10 | `perf/run.ts`; `perf/test/report.test.ts` (exit code on a failed budget) |
| PJ | Optimization journal: straightforward version committed with numbers first; one commit per optimization with before/after, the bottleneck and how it was found (Hermes profile / React Profiler / Perfetto / `EXPLAIN`), what changed, the cost; reverted ones logged |  | B10, B11, B12 | README "Optimization journal" ↔ `git log`; `scripts/check-journal.mjs` checks every `perf(...)` commit appears in the README |

### 1.8 Deliverables

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| D1 | Repo has `apps/mobile`, `apps/api`, `apps/worker`, `packages/shared` | B1 | tree |
| D2 | `cp .env.example .env && docker compose up --build` brings up `postgres`, `redis`, `api`×2, `nginx`, `worker`, `minio`, `rates`, `push`; migrations and seed apply themselves; works on Linux and macOS | B1, B3, B6 | `scripts/smoke.mjs` (`pnpm smoke`): `docker compose ps` lists exactly those 8 services and 9 containers, healthy; register → group → expense → pull via nginx; the seed users can log in. macOS: pending (reviewer's Mac) |
| D3 | One command per platform builds and installs a dev build (`pnpm ios`, `pnpm android`) and one makes a release build for measurements | B7 | `pnpm android`, `pnpm android:release`, `pnpm ios`, `pnpm ios:release`; CI `android-release` + `ios` jobs |
| D4 | Android builds on Linux and macOS, iOS on macOS; without a Mac, the iOS build and iOS e2e run in CI on a macOS runner | B7, B9 | `.github/workflows/ci.yml` job `ios` (`macos-latest`): `expo prebuild`, `xcodebuild` for the simulator, Maestro iOS |
| D5 | Swagger at `/docs`; the generated client matches the schema, checked in CI | B4 | `int/docs.int.test.ts` (`GET /docs` 200 through nginx); CI step `pnpm openapi:check` |
| D6 | `pnpm perf`: all 10 processes within budget | B10, B11 | see 1.7 |
| D7 | Maestro e2e passes on iOS and Android | B9 | CI jobs `e2e-android`, `ios`; locally `pnpm e2e:android` |

### 1.9 Maestro flows

| ID | Flow | Block | Proof |
| --- | --- | --- | --- |
| M1 | Invite link from a closed app → sign-in → group open | B9 | `.maestro/01-invite-cold.yaml` |
| M2 | Airplane mode → 3 expenses, one with a receipt → kill app → open → network → on the second phone everything is there, exactly once each | B9 | `.maestro/02-offline-three-expenses.yaml` + `.maestro/lib/phone-b-verify.yaml`, orchestrated by `scripts/e2e/two-phones.mjs` (two emulators / two simulators) |
| M3 | Two phones offline edit the same amount → conflict screen → choose → identical result on both | B9 | `.maestro/03-conflict.yaml` (orchestrated across two devices) |
| M4 | ₴100 among 3 → balances and "who pays whom" → "Settle up" → balances all zero | B9 | `.maestro/04-split-settle.yaml` |
| M5 | Push → tap from a killed app → the right expense opens (iOS `xcrun simctl push`, Android the same deep link via `adb`) | B9 | `.maestro/05-push-cold.yaml` + `scripts/e2e/send-push.mjs` (platform switch) |
| M6 | (CLAUDE.md) 320 pt width, largest font, dark theme screenshots | B9 | `.maestro/06-a11y-theme.yaml` |

### 1.10 README sections

| ID | Section | Block | Proof |
| --- | --- | --- | --- |
| RM1 | Running the server and the app, tests, `pnpm perf` | B12 | `scripts/check-readme.mjs` (required headings) + a fresh-clone run of the README commands (A1) |
| RM2 | Optimization journal | B10–B12 | PJ |
| RM3 | Sync protocol: what's stored on the phone, the outbox, idempotency keys, versions, the "changes after" cursor | B12 | heading check + review against `sh/sync/protocol.ts` |
| RM4 | Conflicts and why nothing is lost silently | B12 | same |
| RM5 | How a sum is split, where the extra kopeck goes, how "who pays whom" is built | B12 | same |
| RM6 | FX: source, when fixed, what happens offline | B12 | same |
| RM7 | Background jobs and pushes: dedup and grouping | B12 | same |
| RM8 | Decisions made | B12 | every A-id from §3 appears (checked by the script) |
| RM9 | (CLAUDE.md) State transition tables: outbox item, expense sync state, FX rate state, push delivery, refresh token | B12 | heading check |

### 1.11 Acceptance checks

| ID | Check | Expected | How | Command |
| --- | --- | --- | --- | --- |
| A1 | `docker compose up --build` on Linux and macOS; app build on iOS and Android per README | everything comes up and installs with no other manual steps | scripted (Linux); CI (iOS); pending (macOS compose) | `pnpm acceptance:a1` = clean clone in a temp dir → `cp .env.example .env` → `docker compose up --build -d --wait` → `pnpm smoke` → `pnpm android` on the emulator → launch check |
| A2 | Typecheck, lint, client unchanged, tests, CI | pass on every commit | automated | `pnpm verify` (= typecheck, lint, openapi:check, test, test:int, test:adv, build); `scripts/verify-history.mjs` runs `pnpm verify` on every commit via `git worktree` in B12; `act` for the Linux CI jobs |
| A3 | `pnpm perf` on the reviewer's machine | all 10 within budget | automated | `pnpm perf` |
| A4 | Journal vs commit history | straightforward version with numbers; each optimization a separate commit with before/after | scripted | `node scripts/check-journal.mjs` |
| A5 | Airplane mode → 20 actions → kill app → flaky network | all delivered exactly once | automated (device sim, real engine) + e2e | `pnpm test:adv -- acceptance-a5` (20 mixed actions on a simulated device, kill, Toxiproxy `reset_peer` + `timeout` toxics, server counts = 20 effects) and `.maestro/02-…` with toxics on |
| A6 | Two phones edit one expense offline, sync in different orders | same result, nothing lost silently | automated + e2e | `adv/money-sync.adv.test.ts`; `.maestro/03-conflict.yaml` |
| A7 | Delete on one phone while editing on another | not resurrected, editor warned | automated + Jest | `adv/money-sync.adv.test.ts -t "delete wins"`; `deleted-notice.test.tsx` |
| A8 | Thousands of random expenses and shares | shares = amount, balances = 0, phone = server | automated | `pnpm --filter @kitty/shared test`; golden in api + mob + Hermes (`perf/golden-hermes.mjs`) |
| A9 | Foreign-currency expense offline, synced a day later | rate of the expense date | automated | `adv/money-sync.adv.test.ts` |
| A10 | Remove a member | no access, data wiped from their phone, no pushes | automated | `adv/access.adv.test.ts`, `push.adv.test.ts`, `purge.test.ts` |
| A11 | Push from a killed app; logout | right screen opens; no pushes after logout | e2e + automated | `.maestro/05-push-cold.yaml`; `adv/tokens.adv.test.ts -t logout` |
| A12 | Tokens and logs | tokens only in Keychain/Keystore; no tokens or passwords in logs | automated + scripted | lint (`no-restricted-imports` AsyncStorage), `secure-store` Jest, `adv/logs.adv.test.ts`, `node scripts/grep-logcat.mjs` after e2e (also `run-as dev.kitty.app` dumps of SQLite and shared_prefs are grepped for the token) |
| A13 | Another group's receipt or expense by id | refused | automated | `adv/access.adv.test.ts`, `wk/test/receipts.adv.test.ts` |
| A14 | 320 pt width, large system font, dark theme | nothing clipped or overlapping | scripted + manual review | `pnpm e2e:a11y` (`adb shell wm size 960x2080 && wm density 480` = 320 dp; `settings put system font_scale 2.0`; `cmd uimode night yes`; Maestro asserts the full strings are visible and saves screenshots to `docs/a11y/`); Jest snapshot of theme tokens' contrast; iOS in CI: smallest available simulator + `xcrun simctl ui booted content_size accessibility-extra-extra-extra-large` + `appearance dark` (see A30) |
| A15 | README | matches behavior and `pnpm perf` numbers | scripted + manual | `node scripts/check-readme.mjs` (sections, A-ids, the perf table equals `perf/results/latest.json`) |

---

## 2. Deviations (assignment wins; conflicts with CLAUDE.md and how they are resolved)

| # | CLAUDE.md / prompt says | Assignment says | Resolution |
| --- | --- | --- | --- |
| DV1 | `infra/toxiproxy` as a compose service for e2e, perf and acceptance | `docker compose up --build` brings up exactly `postgres, redis, api×2, nginx, worker, minio, rates, push` | Toxiproxy stays (the assignment doesn't forbid it, and it's the only way to cut the network the same way on iOS and Android), but it lives under the compose profile `e2e`. The default `up` starts exactly the 8 listed services. `pnpm e2e:*`, `pnpm perf`, `pnpm test:adv` add `--profile e2e`. |
| DV2 | The skill and invariant tests use 2 workers | the deliverable lists one `worker` service | `worker` is one compose service with `deploy.replicas: ${WORKER_REPLICAS:-1}`. The default is 1; the adversarial/push job runs it with `WORKER_REPLICAS=2` (invariant 6 requires two copies). |
| DV3 | CLAUDE.md: "never push" | CI on every commit | **Overridden by the user (2026-12-03):** each block commit is pushed to its own branch `dev1`, `dev2`, … `devN` on `origin` (github.com/Guts0984/test-assignment-22, public). CI runs on every pushed commit. I watch it in the background and keep working. Green → fast-forward `main` to that commit and push `main`. Red → fix commit on the same branch, push, watch again; later work is rebased onto the fix. `main` only moves forward to commits whose CI is green. Each commit is still verified locally first (`pnpm verify`). See §8.1. |
| DV4 | Docker compose checked on Linux **and macOS** | same | macOS compose can't run here or in GitHub CI (macOS runners have no Docker): _pending: reviewer's Mac — `cp .env.example .env && docker compose up --build && pnpm smoke`_. |
| DV5 | CLAUDE.md: "the worker uses the same shape with modules push, receipts, rates, reconcile, cleanup" | the worker does "pushes, receipt processing, rate recompute" | No conflict, extra modules (reconcile, cleanup) are required by "Redis loss keeps data correct" and "nothing left behind". Logged for transparency. |
| DV6 | Stubs each have `src/config/env.ts` | stubs: fixed table / records pushes | Followed. The stubs are tiny Node (Fastify-free, `node:http`) services; they're not NestJS because the assignment names NestJS only for api and worker. |
| DV7 | Prompt: `docker info` should show "about 8 GB" | "Docker Desktop (4 CPU, 8 GB)" | 7.72 GiB reported = the 8 GB setting minus the VM kernel reserve. Accepted as the reference setup. |
| DV8 | Phone Jest: "Jest + RNTL" for mobile; CLAUDE.md: Vitest for unit tests of `packages/shared` | "Jest + RNTL; server Vitest" | `packages/shared` is neither the app nor the server. It uses Vitest (Node), and the **same golden vectors** run in the mobile Jest suite and on Hermes, so the shared code is proven on every runtime. |
| DV9 | Plan §4.1 said NestJS 12 | NestJS (no version) | **NestJS 11**: `nestjs-zod` (needed for DTOs from the shared zod schemas) supports Nest ≤ 11 only. |
| DV10 | Plan implied the official MinIO image | "MinIO" | `minio/minio` is no longer pullable from Docker Hub or Quay. Compose uses the same server built by Chainguard (`cgr.dev/chainguard/minio`, release 2026-11, amd64 + arm64), pinned by digest. |
| DV11 | CLAUDE.md: shared infra for api and worker under each app | — | Docker builds need no change; TypeScript is pinned to **6.0** (typescript-eslint doesn't support TS 7 yet). pnpm uses `nodeLinker: hoisted` (A39) for Metro. pnpm recorded `minimumReleaseAgeExclude` entries for the Expo SDK 58 packages published days ago. |
| DV12 | Plan §0: run Linux CI jobs locally with `act` | CI on every commit | Not needed: with the §8.1 push workflow the real GitHub runs are the evidence. |
| DV13 | Plan §4.2 and CLAUDE.md put Prisma inside `apps/api` | — | The worker needs the same schema and client, so they live in **`packages/db`** (schema, migrations, client factory, seed). `packages/shared` stays pure. |
| DV14 | Plan §4.6 had `expense_payers`, `expense_split` and `sync_conflicts` tables | — | Payers and split are `jsonb` columns on the expense (written and read as one document, which keeps sync at a constant number of statements); the normalized money is in `ledger_entries`, guarded by deferred triggers. A conflict is persisted in the stored mutation result and on the phone, so no separate table. Passwords use `@node-rs/argon2` (argon2id, prebuilt, no build scripts). |
| DV15 | Plan §8: B7 and B8 are two commits | commit plan | Delivered as **one** commit: the app shell wires the receipt, push and expense features directly, so a B7-only tree would have needed throwaway screens. |
| DV16 | Flows M2 and M3 use "the second phone" | assignment e2e | The second phone is a second install of the same build under the id `dev.kitty.app.b` (its own SQLite, keystore, session and device id) on the same emulator or simulator: two emulators plus Docker do not fit this machine, and macOS runners are slower still. |
| DV17 | CLAUDE.md: "generic auth errors, so the API doesn't reveal which emails exist" | CLAUDE.md vs product need | Login and refresh errors are generic. Register returns `EMAIL_TAKEN`, because a person must learn why sign-up failed; it is rate-limited per IP and per email (docs/SECURITY-TESTS.md "Known and accepted"). |

No technology named by CLAUDE.md is forbidden by the assignment, so no block was removed.

---

## 3. Assumptions and decisions (each one goes into the README "Decisions" section)

| ID | Topic | Decision |
| --- | --- | --- |
| A1 | **Leftover kopeck** | One function `split(total, weights, participants)` uses the largest-remainder (Hamilton) method on BigInt: each participant gets `floor(total·w/W)`, and the `r` leftover minor units go one each to the participants with the largest fractional remainders. **Ties are broken by member id (UUID) ascending**, never by input order, so shuffling participants never moves a kopeck. Equal split = all weights 1, so ₴100/3 → the lowest-id member gets 33.34, the others 33.33. The same rule splits the base-currency amount. Exact mode: the amounts must sum to the total, or `SPLIT_SUM_MISMATCH`. Multiple payers: exact paid amounts that must sum to the total (the UI offers "split payment equally", which calls the same function). |
| A2 | **Settle-up algorithm and guarantee** | Deterministic: (1) take the net balances; (2) match exact opposite pairs (a debtor owing exactly what a creditor is owed), smallest id first; (3) greedily match the largest debtor with the largest creditor, ties by id; repeat. **Guarantee:** at most `n−1` transfers for `n` non-zero members, every person only pays or only receives, transfers sum exactly to balances, and the output is identical on every device for the same balances. It is not always the global minimum (that is NP-hard); the README says so. Property tests check the sum, the `n−1` bound, determinism, and that zero-sum pairs are always collapsed into one transfer. |
| A3 | **FX math** | Rates are integers scaled by 10^9 (`rate_e9`). `base = round_half_even(amount_minor × rate_e9 × 10^exp(base) / (10^9 × 10^exp(cur)))` in BigInt (products exceed 2^53). The converted base total is then split with the same weights and A1, so base shares sum exactly. Currency exponents come from a fixed ISO-4217 table in `shared` (UAH, USD, EUR, PLN, GBP = 2; JPY = 0). Hermes BigInt support is proven by the golden vectors running on Hermes (INV1). |
| A4 | **Which rate an offline foreign-currency expense uses before its rate is fixed** | **None.** It is stored and shown with its original amount and a "rate pending" badge, and it is **excluded from balances and settle-up** until the server fixes the rate. The balance header shows "1 expense awaiting rate (US$12.00)". Every device does the same, so phones never show a guessed number that later changes. Base-currency expenses are never pending. When the pull brings the fixed rate, the incremental balances apply its effect (A16). |
| A5 | **When the rate is fixed** | The server fixes it on **first calculation**: the first time it accepts the expense (or a change of its `currency` or `date`), it looks up `rates_cache`, then the `rates` stub for **the expense date**. The stub returns the latest table rate on or before that date. The value is stored on the expense (`rate_e9`, `rate_date`, `rate_fixed_at`) and never recalculated. Editing `amount` keeps the rate; editing `currency` or `date` fixes a new rate for the new pair or date (it is a different calculation). If the stub is down or has no rate, the expense stays `pending`, and the worker's `rates` job retries with backoff and fixes it later. |
| A6 | **"The same settlement from two phones"** | Two devices (the payer's two phones, or payer and payee) tap "Settle up" on **the same suggested transfer** from the same synced state. The settlement id is deterministic: `UUIDv5(groupId ‖ from ‖ to ‖ amount ‖ basisVersion)`, where `basisVersion` is the group version the phone's balances were computed from. Both phones produce the same id, the PK dedupes it, and the second gets `duplicate` with the stored result. A double tap gives the same id too (and the button is disabled while saving). A manual "record a payment" with a custom amount uses a random UUIDv7, because it is a different intent. |
| A7 | **Push grouping window** | Per (recipient device, group): the first qualifying event opens a window of `PUSH_GROUP_WINDOW_MS = 60 000`; the push is sent when the window closes and covers every event in it. One event → "Anya added "Dinner" — your share ₴450.00", tap opens that expense. Several → "Anya and Ben added 5 expenses in "Trip" — your share ₴1,230.00", tap opens the group. Consequence: a single push arrives up to 60 s after the expense (the price of "5 in a minute = 1 push"). Events: only `expense.created` where the recipient is a payer or a participant and is not the author. |
| A8 | **Conflict granularity** | Fields with their own version: `title`, `category`, `date`, `amount` (amount + currency together), `payers`, `split` (mode + participants + weights/amounts), `receipt`, `note`. A mutation carries `baseVersions` for each field it changes. Each field merges independently; after merging, the result is validated with the shared schema (for example, exact split must equal amount); if invalid, the fields involved become a conflict instead. A same-field edit with a stale base and a different value → the server keeps its value, records `sync_conflicts(mine, theirs)`, and returns `conflict` to the later device, which shows the both-versions screen. Equal values never conflict. Delete wins over any edit (`EXPENSE_DELETED`, the local edit is dropped with a visible notice). |
| A9 | **Parallel refresh grace** | The client serializes refresh with a single-flight lock (one refresh in flight per app process). Across processes (for example, the background upload task and the app), the server allows a **grace window** of `REFRESH_GRACE_MS = 10 000`: a just-rotated token reused by the **same device id** within 10 s returns `409 REFRESH_RACE` (no revocation), and the client re-reads the newest token from SecureStore and retries. Any other reuse (outside the window, or another device) revokes the whole family → `401 REFRESH_REUSED`. |
| A10 | **Rate limiter fail mode** | Redis counters (`INCR`+`PEXPIRE` in one Lua script, shared by both api copies). If Redis is unavailable: **auth endpoints** (login, register, refresh, invite accept) fall back to a per-process in-memory limiter with the same limits (fail-safe, not open, not closed); **sync and uploads fail open** (they are authenticated, and data correctness never depends on the limiter). Every limit and window is an env variable; `perf/.env.perf` loosens them. |
| A11 | **SQLite library** | **op-sqlite** (JSI, New Architecture compatible, `executeBatch`, fast raw-array reads for the 5 000-row list; perf matters most). The sync engine core in `shared` depends on a `SqlPort` interface; adapters: op-sqlite on the phone, `node:sqlite` (built into Node 24) in Jest and in the attacker's simulated device. If op-sqlite fails to build with Expo SDK 58 in B7, the fallback is expo-sqlite behind the same port, logged here. |
| A12 | **Socket.IO stickiness** | **WebSocket transport only** (`transports: ['websocket']` on the client and server), so no sticky sessions are needed; nginx round-robins upgrades between the two api copies. `@socket.io/redis-adapter` broadcasts across copies. Auth is the access token in the handshake `auth` payload (never the query string). Rooms: `user:<id>`, `group:<id>`; joining is server-side only. Events carry only `{groupId, version}`, and the client then pulls (so a socket can't leak more than a version number). On member removal, `io.in('user:<id>').socketsLeave('group:<g>')` runs through the adapter on every copy. |
| A13 | **Money formatting** | One pure `formatMoney(minor, currency)` in `shared` (no `Intl`, so Hermes = Node): English style, symbol before the number, comma thousands separator, exponent-many decimals: `₴1,200.00`, `US$12.50`, `€3.00`, `zł4.10`, `£2.00`, `¥500`. Negative values get a leading minus. UI and push texts use it. |
| A14 | Language | UI, README, docs, push texts are in English (only ASSIGNMENT.md is Russian). The push follows the assignment's example: `Anya added "Dinner" — your share ₴450.00`. |
| A15 | **Sync cursor** | Each group has a monotonic `version` (a `bigint` incremented under the group row lock in every write transaction), so commit order equals version order inside a group and a pull can never skip an in-flight write. The client cursor is a map `{groupId: version}` plus a user-level `membershipVersion`; "changes after N" means `version > N` for that group. Pull returns changed entities, tombstones (`deletedAt`), fixed rates and `revokedGroupIds`. Pages are capped by `SYNC_PULL_LIMIT`. |
| A16 | **Incremental balances (perf #4)** | Each expense and settlement stores its per-member base-currency effect (`ledger entries`, summing to 0). Balances are a materialized table `member_balances(group, user, net)`. A change applies `new effect − old effect` to the affected rows only (O(participants)), in the same transaction (Postgres) and SQLite transaction (phone). Settle-up runs on the 20 balances, not on the 5 000 expenses. A property test checks incremental = full recompute after random create/edit/delete/rate-fix/settle sequences; `assertMoney` checks it in the db after every adversarial test. |
| A17 | Idempotency storage | `processed_mutations(mutation_id PK, user_id, device_id, payload_hash, result jsonb)` written in the same transaction as the change. A replay with the same hash returns the stored `result`; the same id with another hash → `IDEMPOTENCY_KEY_REUSED`, nothing written. The client's mutation id is a UUIDv7 created when the outbox row is written. |
| A18 | Batch sizes | The client pushes up to `SYNC_PUSH_BATCH = 200` mutations per request (server cap `SYNC_MAX_BATCH = 500`), so 500 changes = 3 push requests + 1–2 pulls ≤ 5. Invalid items in a batch are rejected one by one with codes; valid ones apply. |
| A19 | Who can remove members | The group owner removes members; anyone can leave. A removed member's past expenses and balances stay in the group (shown as "former member") so money stays consistent; they lose all access. Removing the owner is not allowed (`OWNER_CANNOT_LEAVE`). |
| A20 | Invites | An invite link is `${PUBLIC_WEB_ORIGIN}/i/<code>`, where `code` is 32 random bytes in base64url; only its SHA-256 is stored. Default expiry 7 days, revocable by the owner, reusable until expiry. Android `intent-filter` for the http(s) link host and `kitty://`; iOS associated domains for production. Local dev can't verify App Links over plain HTTP, so the fallback page at `/i/<code>` also redirects to `kitty://invite/<code>` (Android `intent://…;S.browser_fallback_url=…`). Maestro opens the link with the app killed; a pending invite code survives the sign-in step in memory and SQLite. |
| A21 | Push transport and device tokens | The `push` stub replaces APNs/FCM. Each installation has a random device id and a random "push token" created on first launch (SecureStore) and registered with `platform`. The worker sends to the stub; the stub records each send and shows it on `GET /`. Taps are simulated as the assignment says: `xcrun simctl push` on iOS (expo-notifications handles it) and the same deep link via `adb` on Android. The notification payload carries only `kitty://group/<g>/expense/<e>`. |
| A22 | Push exactly-once | Postgres outbox: `notification_events` (unique per expense × recipient) → `push_batches` (unique per device × group × window_start) → send. The worker claims a due batch with `FOR UPDATE SKIP LOCKED`, re-checks membership and device registration (removed members and logged-out devices are dropped), sends with the batch id as the provider idempotency key (`apns-collapse-id` style; the stub dedupes on it, like a device collapsing identical ids), then marks it `sent`. A worker killed between send and mark → retry → the stub dedupes it, so the device shows one notification. BullMQ only carries "batch X is due" (`jobId = batchId`); the reconciler re-enqueues due batches from Postgres after Redis loss. |
| A23 | Logout | `POST /auth/logout` deletes the device's push registration and revokes the refresh family **before** local data is cleared. If offline at logout, the app stores a "pending logout" record (device id + refresh token) in SecureStore and finishes it on the next network; until then the local notification handler drops all notifications when nobody is signed in, and any new sign-in on that device replaces the registration. |
| A24 | Receipts upload path | The phone compresses to JPEG (long edge 1600 px, quality stepped down from 0.8 until ≤ 400 KB; `expo-image-manipulator` output carries no EXIF). It asks the api for a **presigned POST** (`content-length-range` ≤ `RECEIPT_MAX_BYTES`, `Content-Type: image/jpeg`, exact key, 5 min TTL). Uploads go through nginx at `/<bucket>/…` (the presign host is the request origin, checked against `PUBLIC_ORIGINS`, so it works from `10.0.2.2` and `localhost`). A local Expo module `background-upload` runs the upload with **WorkManager** (Android) and a **background URLSession** (iOS), so it survives backgrounding and app kill; the queue is persisted in SQLite and re-checked on launch. Then a `receipt.attach` mutation goes through the outbox. The worker verifies each object (JPEG magic, size, strips EXIF/APP1/APP13 segments losslessly if present, rejects non-JPEG). Unattached uploads are swept after `ORPHAN_RECEIPT_TTL_HOURS`. The phone deletes its temp files after upload. |
| A25 | Receipt read | `GET /receipts/:id/url` → membership check → presigned GET, `RECEIPT_URL_TTL_SEC = 300`. Phones cache the image in the app cache dir; purged on revocation. |
| A26 | Error format | `{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [{ "path": "amount", "issue": "not_integer" }], "requestId": "…" } }`. Codes are a closed enum in `shared`. Unknown errors become `500 INTERNAL` with a request id and no stack or SQL; adversarial tests prove no input reaches it. |
| A27 | Seed and logins | 5 users `anya@kitty.dev`, `ben@…`, `chen@…`, `dana@…`, `eli@…`, password `Kitty-demo-2026!` (dev only, written in the README). 3 groups with base UAH, EUR, USD; 100 expenses over the last 60 days in UAH/USD/EUR, all split modes, 12 with receipts (small generated JPEGs in MinIO). Fixed UUIDs, idempotent. Runs in the api entrypoint under a Postgres advisory lock (migrations first), so two api copies never race, and no extra compose service is needed. |
| A28 | Rates stub data | A committed JSON table `infra/stubs/rates/data/rates.json` covering 2025-01-01 → 2027-12-31 for USD, EUR, PLN, GBP, JPY vs UAH, as `rate_e9` integers generated once by a deterministic script (also committed). Weekends are missing on purpose (the stub returns the latest earlier date). A test-only admin endpoint (`RATES_ADMIN_ENABLED`, off by default) toggles an outage and edits a value, to prove fixed rates don't move. Cross rates via UAH with integer math. |
| A29 | Two-phone e2e | Two Android emulators locally and in CI (the e2e AVDs use 2 cores / 2 GB; only perf uses the 4 core / 4 GB reference profile), two simulators on the iOS runner. `scripts/e2e/two-phones.mjs` runs per-device Maestro sub-flows in the required order. |
| A30 | 320 pt on iOS | No current iOS simulator is 320 pt wide; the 320-wide check runs on Android (`320 dp` via `wm size`/`wm density`). iOS in CI checks the largest accessibility font and dark mode on the smallest available simulator. |
| A31 | API client generator | `orval` (fetch client, zod-free types) writes `apps/mobile/src/shared/api/generated` from `openapi.json`. `openapi.json` is produced by `apps/api/scripts/openapi.ts`, which boots Nest in `preview` mode (no db/Redis connections). |
| A32 | Prisma version | Prisma **7.10** (latest stable; 8.x is still RC). Prisma owns migrations and simple reads; raw parameterized SQL (`$queryRaw` tagged templates, `unnest` arrays) for batched sync writes, locks and constraints. |
| A33 | History | `expense_history` is append-only (a trigger rejects UPDATE/DELETE): one row per change with actor, time, version, and `changes: [{field, old, new}]`. Settlements and member joins/removals appear in the group activity list. |
| A34 | Time and dates | An expense `date` is a calendar date (`YYYY-MM-DD`) chosen by the user in their local time; FX uses it as is. Timestamps are UTC. Tests use an injectable clock everywhere. |
| A35 | Categories | A fixed list in `shared`: food, transport, lodging, groceries, entertainment, utilities, shopping, other. |
| A36 | Golden vectors on Hermes | Automated through the perf release build (a launch argument runs them and logs to logcat) and checked by `pnpm perf`; logged as the "phone = server on Hermes" proof. |
| A37 | Perf data on the phone | `pnpm perf` generates the 5 000-expense group on the server (≤ 10 s, `COPY`-style batched inserts) and the phone gets it through a real first sync (that is process #5), which then serves #1–#4 and #6–#8. |
| A38 | Max amount | `MAX_AMOUNT_MINOR = 10^12` (₴10 billion); larger → `AMOUNT_TOO_LARGE`. Amounts are positive integers; `0` and negatives are rejected. |
| A39 | pnpm + Metro | Expo monorepo support with `node-linker=hoisted` only if Metro resolution breaks (logged if used). |
| A40 | Refinement of A6 | The settlement id is `UUIDv5(groupId, from, to, amount, number of settlements from→to the phone already knows)`. Using that count instead of the group version means unrelated group changes don't break dedup, and the same debt reappearing later gets a new id. |
| A41 | Refinement of A8 | Each field stores `{version, deviceId}`. A field conflicts only if **another device** wrote it after the base version, so a device's own chain of offline edits never conflicts with itself. `money`, `payers` and `split` are accepted or conflicted together. Which of two same-field edits is held by the server depends on arrival order; both phones converge, and the person who arrived second chooses. |
| A42 | Refinement of A15 and §4.4 | Pull is one response without pages (5 000 expenses must arrive in one first sync); `SYNC_PULL_LIMIT` and `membershipVersion` are dropped. A group the phone has a cursor for but is no longer a member of is returned in `revokedGroupIds`. The push response carries a snapshot of the entities it touched. |
| A43 | Local database | The phone's SQL migrations and the engine's local writes live in `packages/shared/src/sync/local` behind a SQLite port, so the app and the simulated test device run identical code. A visible row = last server state + pending outbox changes on top. |
| A44 | Group creation | A group can be created offline: it is a `group.create` mutation. |
| A45 | Refinement of A9 | The successor of a refresh token is derived from it (HMAC with the server pepper). Within `REFRESH_GRACE_MS`, the same device presenting the just-rotated token gets the **same** successor (200), so parallel refreshes and a lost response never sign the person out; there is no `REFRESH_RACE` answer. Once the successor has been used, or after the window, or from another device, the whole family is revoked. Trade-off: a refresh response lost for longer than the window signs the person out. |
| A46 | Sessions and invites | One live session family per installation: signing in revokes earlier ones on that device. A removed member can come back only through an invite created after the removal. Access tokens are checked without a database lookup (10 minute lifetime); group access is read from Postgres on every request, so removal is immediate. |
| A47 | Rate fixing | Rates are fetched after the push commits, so a slow or broken rates service never blocks a write; the worker retries pending ones. |
| A48 | Author device | The device that authored a change is taken from the access token, never from the request body. |
| A49 | Realtime | Socket.IO is a functional factory attached to the HTTP server, not a Nest gateway. `access.changed` names no group; `group.changed` carries only an id and a version. A device that just created a group is told by `access.changed`, because the room join takes a Redis round trip. |
| A50 | S3 credentials | The api and worker sign in to MinIO with `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`; there are no separate `S3_ACCESS_KEY`/`S3_SECRET_KEY`. The credentials never leave the server side. |
| A51 | Receipt keys | Phones upload to `uploads/…`; the worker writes cleaned bytes to `receipts/…`, which no signed upload can touch. Only verified receipts get download links. A receipt is attached by an ordinary `expense.update` after the upload, so there is no `receipt.attach` mutation. Routes are nested under the group so the membership guard covers them. |
| A52 | Push batches | A batch is frozen (`sending`) before the provider call, so a resend after a crash has the same content. Membership and device rows are locked during the send, so removal or logout cannot complete halfway through one. An expense deleted before the window closes is not announced. The share is shown in the expense currency; totals of different currencies are listed, not added. |
| A53 | Reconciler | The worker asks for every kind of work every `RECONCILE_INTERVAL_MS` (5 s); handlers read what is due from Postgres. So a push goes out within window + 5 s, and pending rates have no separate backoff setting. |
| A54 | Shared server infrastructure | The storage client lives in `packages/db` next to the database client, because the api and worker both need it. |
| A55 | Expense form | One `save-expense` feature serves both add and edit. Date is typed as YYYY-MM-DD (no date-picker dependency). Money is parsed with the shared integer parser. |
| A56 | Settling | A suggested transfer can be recorded with a changed amount (partial payment). |
| A57 | Receipts on the phone | Photos wait in the cache folder per group and are deleted after upload, on removal from the group and on logout. The signed upload link lasts 1 hour (`RECEIPT_UPLOAD_TTL_SEC=3600`) so a deferred background job can still use it; an expired one is signed again. Receipts are viewed online only. |
| A58 | Local list | The first version re-reads every query after any local write and has no extra index; optimizations come with measurements (B11). |
| A59 | iOS server stack | GitHub macOS runners have no Docker, so the `ios` job runs the same api, worker and stubs natively with Postgres, Redis, MinIO, nginx and Toxiproxy from Homebrew (`scripts/ci/native-stack.mjs`). Docker is still what every other job and the dev machine use. |
| A60 | Loose limits | e2e, perf and acceptance start the stack with `infra/compose.loose-limits.yml` (`pnpm stack:loose`). |
| A62 | Login limits | The per-email login limits do not apply to a device that has already signed in to that account, so an attacker cannot lock the owner out. That database check runs only after the IP buckets allowed the request. |
| A69 | Device ids | A device id with a live session of another account is refused (`DEVICE_IN_USE`); the phone then generates a new device id and push token. After a logout the id is free for the next account. |
| A63 | Immediate token stop | Logout, refresh-token reuse and a device switching accounts record a revocation time per device in Redis (TTL = access-token lifetime); older access tokens are refused. If Redis is down the check fails open and tokens expire within their lifetime. |
| A64 | Pending rates | Each pass fixes the least recently tried expenses first (`rate_tried_at`), so dates that never resolve cannot starve newer ones. |
| A65 | Dates and notes | New expense dates must be 2000-01-01..2099-12-31 (checked on push and in the form); stored dates are read as any ISO date, so older rows never break pull. Notes may contain line breaks (CRLF stored as LF). |
| A66 | Receipt photo life | The phone keeps a photo until the attaching change leaves the outbox; if the server swept the upload meanwhile, it is uploaded again. |
| A67 | Offline logout | Logout clears the app's notifications from the shade; new ones are hidden by the handler while nobody is signed in. The phone stays registered with the OS so the next sign-in gets pushes. |
| A68 | Parallel checkouts | A second checkout on one machine sets its own `COMPOSE_PROJECT_NAME` and host ports in `.env` (every published port is an env variable). |
| A61 | e2e network cut | The e2e build reaches the server only through Toxiproxy; flows cut it over its HTTP API on both platforms. |
| A70 | Perf probe | Marks, the JS frame counter and blank-row tracking live in `*.perf.ts` modules; `apps/mobile/metro.config.js` resolves every `*.perf` import to its `*.noop` sibling unless `EXPO_PUBLIC_APP_ENV=perf`, so release bundles carry none of it (checked: the frame counter string is absent from the release bundle). The app writes `KITTY_PERF <event> k=v` lines to logcat; `pnpm perf` reads them with `logcat -v epoch`, so every phone timing uses the device clock. |
| A71 | How each phone number is taken | P1: ActivityTaskManager `START` line → `groups-ready` (first frame after the groups list has data). P2: tap → first frame of the group's list, in-app. P3: back-to-back `input swipe` flings run on the device; UI FPS = frames rendered (`dumpsys gfxinfo`) per second of scrolling, capped at the 60 Hz display; JS FPS = the in-app `requestAnimationFrame` counter; a blank row = a row the list shows for the current scroll offset that has not been committed yet. P4: Save → the group's balance and who-pays-whom recomputed. P5: sign-in → first sync done; bytes are what nginx wrote for `/sync/pull` (after gzip); memory = peak TOTAL PSS. P6: a device-log mark when Toxiproxy lets traffic through again → outbox empty; requests counted in the nginx log. P7: the receipt path of the form (compress, queue, sign, hand to the background uploader) on a 4000×3000 JPEG; longest frame = max of the gfxinfo histogram and the JS frame gap; memory = PSS peak − PSS before. P8: PSS every 10 s, median of minute 1 vs the last minute. |
| A72 | Units | MB in the budgets is read as decimal (1 000 000 bytes), the stricter reading. |
| A73 | Emulator GPU | The reference AVD renders with the host GPU (`-gpu host`, `hw.gpu.mode=host`); software rendering lagged badly and would have measured the emulator, not the app. `EMULATOR_GPU=guest` is the fallback for a machine without a GPU. |
| A74 | Server load (P10) | 200 devices = 20 accounts × 10 device sessions, signed in before the clock starts. They write to 50 groups of 4 (each account is in 10 of them, one per session), made apart from process 0's data, so the 5 000-expense group stays as process 0 made it. Each device already holds all of its groups and sends a cursor for each (a first pull per account before the clock), as a phone that synced before does. Each round every device pushes one expense and pulls its changes, all at once through nginx to both api copies; 5 rounds; p95 over every request. Writes to one group are ordered by that group's row lock by design (the server assigns the group's cursor), so 200 devices writing to a single group at the same moment queue behind each other; four people of one group syncing together is the realistic peak. The statement count per push comes from `x-query-count` (`QUERY_COUNTER=true` in the perf profile) for 1, 10, 100 and 500 changes. |
| A75 | nginx log in perf | Docker Desktop's full `docker logs` read stops at the end of the first log file, so after enough traffic new nginx lines never appear (P5 bytes and P6 requests read 0). `pnpm perf` marks a point on the Docker VM's own clock, reads the log from the end (`--tail`, with daemon timestamps) and keeps lines at or after the mark; a scenario with no matching request fails instead of reporting 0. |
| A76 | P3 flings | `input swipe` of 60 ms (a full-speed fling; 40 ms registers as no move), 0.6 s apart so the momentum carries, until the in-app probe reports the list's last row, then the same back to the first row. |
| A77 | CI emulator dialogs | The CI emulator hides system error dialogs (`hide_error_dialogs`): on a slow runner the launcher's "isn't responding" dialog once covered the app and failed flow 1. A hang of the app itself still fails the flow's waits. |
| A78 | P6 network cut | Process 6 ("the network came back") cuts the phone's own network with Android airplane mode, so the app hears the OS network event as a real phone does; the clock starts when airplane mode is switched off, so the OS reconnecting counts against the app. Cutting the server side with Toxiproxy (still used by every e2e flow, as iOS has no airplane mode) measured the socket retry timer instead. |
| A79 | Screen refresh after a local write | The SQLite port notes which tables each committed task wrote and announces them. Small queries (group header, balances, notices) re-read after every write; the whole-group lists (expenses, history) only when a table they read was written, so sync bookkeeping (outbox attempts) never re-reads 5 000 rows. Long list reads go on a background lane that starts only after a macrotask with nothing else queued, so a series of short reads is not split by a 45 ms list read. Found with the perf build's slow-SQL log on process 4. |
| A80 | Sync after a local save; P10 measured miss | Saving an expense asks for a sync once the screen's small queries have read again (1 s timer as backstop), and the whole-group lists refresh 100 ms after the small queries, so the save's follow-up reads are not queued behind the sync's SQL or a 5 000-row read. The push job is enqueued without awaiting Redis (the reconciler rebuilds lost jobs from Postgres). P10's 100 ms p95 for 200 devices at once is not reached on the 4 CPU / 8 GB Docker profile after cutting a push to 5 statements and a pull to 1: recorded as a measured miss with its numbers. |
| A81 | Flow 06 on iOS | Flow 06 (320 pt width, largest text, dark theme) is acceptance item 14, not one of the assignment's e2e flows. It runs on Android only: on the CI Mac each swipe at the largest text size takes about 4 s and Maestro's `back` does not exist on iOS, so the flow failed for test-tool reasons. The five e2e flows the assignment lists run on both platforms. |
| A82 | Flow 02 on iOS (open gap) | Flow 02 (airplane mode, three expenses with a receipt, second phone) runs on Android only for now: on the CI Mac, Maestro's `addMedia` (the receipt photo put into the simulator's library) times out before the first step. The assignment asks for this flow on iOS too, so this is an open gap, not a decision: the next step is to add the photo with `xcrun simctl addmedia` from the runner instead of Maestro. |
| A83 | Flow 03 on iOS (open gap) | Flow 03 (two phones edit one expense offline, the conflict is shown and resolved) is taken off the iOS CI list at the owner's request, to get a green main sooner: in CI run 41 it failed on iOS ("Conflict: choose a version" never appeared), not yet looked into. It still runs on Android. The assignment asks for it on iOS too, so this is an open gap: put `'3'` back in the iOS list in `scripts/e2e/run.mjs` and run `pnpm e2e:ios -- 3` on the CI Mac. |
| A84 | Token/password log check on iOS (open gap) | The e2e run greps the device log for tokens and passwords after the flows. It runs on Android (`adb logcat`) only: on iOS the 30-minute simulator log was over 256 MB and broke the buffer, and the check was taken off at the owner's request to get a green main. The next step is to collect `xcrun simctl spawn booted log show --predicate 'process BEGINSWITH "Kitty"'` into a file and grep it. |

---

## 4. Architecture

### 4.1 Stack

| Part | Choice |
| --- | --- |
| Mobile | Expo SDK 58 (RN 0.88.1, React 19.3, New Architecture, Hermes), dev client, expo-router 58, TanStack Query 5, React Hook Form + Zod 4, Reanimated 4.7 + worklets, FlashList 2.3, op-sqlite, expo-secure-store, expo-notifications, expo-image-manipulator, expo-image-picker/camera, @react-native-community/netinfo, socket.io-client, local Expo module `background-upload` |
| API | NestJS 11, `@nestjs/swagger`, `nestjs-zod` 5 (DTOs from shared zod), Socket.IO 4.8 + `@socket.io/redis-adapter`, Prisma 7.10, `ioredis`, pino with redaction, argon2 (argon2id), `jose` for JWT (HS256, algorithm pinned), helmet |
| Worker | NestJS 11 + BullMQ 6, same infra factories |
| DB | PostgreSQL 16, Redis 7, MinIO |
| Shared | Pure TS: zod schemas, error codes, money (split, FX, balances, incremental, settle-up, formatting), sync protocol types, merge rules, client sync engine core |
| Tests | Vitest 5 + `unplugin-swc` (shared, api, worker, stubs), fast-check 4, Jest 30 + jest-expo + RNTL (mobile), Maestro 2.13, Toxiproxy, Flashlight |
| Tooling | pnpm 12 workspaces, TypeScript strict, ESLint flat config + `eslint-plugin-boundaries`, Prettier, GitHub Actions, `act` |

### 4.2 Folder tree

```
.
├── apps/
│   ├── mobile/
│   │   ├── app/                    expo-router route files only (thin default exports of src/pages)
│   │   ├── modules/background-upload/  local Expo module: WorkManager (Android) / background URLSession (iOS) uploads
│   │   ├── src/
│   │   │   ├── app/                providers (db, query client, auth, theme), boot sequence, deep-link and push wiring
│   │   │   ├── pages/              one screen composition per route (groups, group, expense, edit, balances, history, conflict, auth, invite)
│   │   │   ├── widgets/            expense-list, balances-panel, settle-up-list, conflict-view, history-feed, group-header
│   │   │   ├── features/           sign-in, sign-up, sign-out, create-group, invite, accept-invite, add-expense, edit-expense,
│   │   │   │                       delete-expense, settle-up, resolve-conflict, attach-receipt, remove-member
│   │   │   ├── entities/           group, member, expense, balance, settlement, receipt, rate: types, local repo queries, small UI
│   │   │   └── shared/             ui kit, theme tokens, api/generated (orval), db (op-sqlite client + migrations), sync adapter,
│   │   │                           secure-store, logger (redacting), config/env.ts, perf (frame counter, perf-build only)
│   │   ├── app.config.ts, eslint.config.js, jest.config.ts, metro.config.js, babel.config.js
│   ├── api/
│   │   ├── prisma/                 schema.prisma, migrations (Prisma + raw SQL constraint/trigger migrations), seed/
│   │   ├── scripts/                openapi.ts (writes openapi.json in preview mode), entrypoint (migrate + seed under advisory lock)
│   │   ├── src/
│   │   │   ├── config/env.ts       zod env, the only reader of process.env
│   │   │   ├── main.ts, app.module.ts
│   │   │   ├── modules/            auth, users, devices, groups, members, invites, expenses, settlements, sync, receipts, rates, realtime, health
│   │   │   │   └── <domain>/       *.module|controller|service|gateway.ts (thin), domain/ (pure), dto/, repo/, *.spec.ts
│   │   │   ├── common/             guards (auth, membership), filters (error schema), interceptors (request id, query counter), pipes, rate-limit
│   │   │   └── infra/              prisma, redis, minio, bullmq, logger factories
│   │   └── test/
│   │       ├── integration/        Nest against real Postgres/Redis/MinIO
│   │       ├── adversarial/        attack suites (*.adv.test.ts)
│   │       └── attacker/           client(), device(), net (Toxiproxy), burst(), socket(), worker, redis, push, clock, assertMoney
│   └── worker/
│       ├── src/config/env.ts, main.ts, app.module.ts
│       ├── src/modules/            push (outbox, batching, send), receipts (verify, strip EXIF), rates (fix pending), reconcile, cleanup (orphan sweep)
│       │   └── <job>/              *.module|processor|service.ts (thin), domain/ (pure), repo/
│       ├── src/infra/              shared factories (prisma, redis, minio, bullmq)
│       └── test/
├── packages/
│   └── shared/src/
│       ├── money/                  amount, currency table, split, fx, balances (full + incremental), settle-up, format
│       ├── schemas/                zod: auth, group, member, invite, expense, settlement, receipt, sync, errors
│       ├── errors/                 error code enum + error schema
│       ├── sync/                   protocol types, merge/conflict rules, client sync engine core (ports: SqlPort, Transport, Clock)
│       ├── golden/                 golden vector generator + vectors.json
│       └── result.ts, ids.ts (uuidv7/v5 pure, randomness injected)
├── infra/
│   ├── nginx/                      nginx.conf: upstream api×2, websocket upgrade, /docs, /i/, /<bucket>/ → minio, real-IP handling
│   ├── stubs/rates/                fixed FX table by date (node:http, src/config/env.ts, data/, test/)
│   ├── stubs/push/                 APNs/FCM stand-in: records sends, HTML page of sends, dedupe by message id
│   ├── emulator/                   Pixel 7 API 35 AVD profile (config.ini fragment) + create/start scripts (Node)
│   └── toxiproxy/                  proxy definitions for e2e/perf/acceptance (compose profile e2e)
├── .maestro/                       flows/ (M1–M6), lib/ (shared steps), perf/ (P8 loop etc.)
├── perf/                           run.ts (pnpm perf), datagen.ts, scenarios/p1…p10, budgets.ts, .env.perf, results/
├── scripts/                        smoke, verify, check-readme, check-journal, grep-logcat, e2e orchestrators, android/ios wrappers (Node)
├── docs/                           BUGS_FOUND.md, SECURITY-TESTS.md, perf/, a11y/ screenshots
├── .github/workflows/ci.yml
├── docker-compose.yml  .env.example  plan.md  CLAUDE.md  ASSIGNMENT.md  README.md
└── package.json  pnpm-workspace.yaml  tsconfig.base.json  eslint.config.js
```

### 4.3 Data flow

```
 Phone ───────────────────────────────────────────────────────────────────────────────
  UI (pages/widgets) ──reads──▶ TanStack Query ──▶ local repos ──▶ SQLite (op-sqlite)
  features ──write tx──▶ SQLite: entity rows + ledger effect + balances delta + outbox row   (one transaction)
                         └─ emits db-change event ─▶ query invalidation (UI updates < 50 ms, no network)
  Sync engine (shared core + RN adapter)
     triggers: app start, NetInfo online, socket "group.changed", outbox write (debounced), foreground
     push: outbox (≤200/batch) ─HTTP─▶ nginx ─▶ api(A|B) /sync/push ─▶ results ─▶ ack/remove, conflicts, rejects
     pull: cursors {groupId: version} ─▶ /sync/pull ─▶ upsert rows, apply tombstones, apply balance deltas,
           purge revoked groups, store rates ─▶ invalidate
  Secure store: refresh token, device id, push token, pending logout.   Access token: memory only.
  Background upload module: queue in SQLite → native WorkManager/URLSession → nginx → MinIO (presigned POST)

 Server ──────────────────────────────────────────────────────────────────────────────
  nginx :8080 ─┬─▶ api#1 ─┐      REST + /docs + /i/<code> fallback page + Socket.IO (websocket only)
               ├─▶ api#2 ─┤
               └─▶ minio (/<bucket>/ path, presigned POST/GET only; the bucket is private)
  api ──tx──▶ Postgres (source of truth: entities, ledger, balances, versions, processed_mutations,
                        notification_events, push_batches, receipts, rates_cache)
  api ──▶ Redis: limiter counters, Socket.IO adapter, BullMQ producer ("batch due", "receipt uploaded", "rate pending")
  api ──HTTP──▶ rates stub (fix rate on first calculation)
  worker ──▶ BullMQ consumers ──▶ Postgres (claim with SKIP LOCKED) ──▶ push stub / MinIO / rates stub
  worker reconciler (every RECONCILE_INTERVAL_MS) ──▶ rebuilds due jobs from Postgres after Redis loss
  realtime: after commit, api publishes "group.changed {groupId, version}" to room group:<id> via the Redis adapter
```

### 4.4 Sync protocol

- **Mutation** (`shared/sync/protocol.ts`, zod):
  `{ id: uuidv7 (idempotency key), deviceId, type: 'expense.create'|'expense.update'|'expense.delete'|'settlement.create'|'settlement.delete'|'receipt.attach'|'group.create'|'group.update', groupId, entityId, baseVersions?: Record<Field, number>, payload, clientCreatedAt }`.
  Never accepted from the body: `createdBy`, `version`, `rate*`, `baseAmount`, `fieldVersions` (`.strict()` schemas: unknown keys → `VALIDATION_FAILED`).
- **Push** `POST /sync/push { mutations: Mutation[≤500] }` → `{ results: [{ id, status: 'applied'|'duplicate'|'conflict'|'rejected', code?, entity?, conflict? }], versions: {groupId: version} }`. Server per batch: authorize every `groupId` against membership in one query; load `processed_mutations` for all ids in one query; lock affected group rows in id order (`SELECT … FOR UPDATE`, deadlock-free); load current entities in one query; pure domain decides each mutation; write everything with `unnest`-batched statements; insert `processed_mutations` results; bump group versions; commit; publish socket events. A constant number of SQL statements per batch (tested).
- **Idempotency:** A17. The outbox row keeps its id across retries and kills.
- **Versions:** the group version is bumped once per transaction; every changed row gets `version = new group version`; each field records the version that last changed it (`field_versions jsonb`).
- **Pull** `POST /sync/pull { cursors: {groupId: version}, membershipVersion }` → `{ groups, members, expenses, settlements, history, rates, tombstones, revokedGroupIds, cursors, hasMore }`. New groups start from 0 (full snapshot). Removed memberships return `revokedGroupIds` and the phone purges.
- **Tombstones:** deleted expenses and settlements keep their row with `deleted_at`; pull returns `{id, deletedAt, version}`; the phone deletes locally and reverses the balance effect.
- **Revocations:** membership removal bumps the user's `membership_version`; pull compares and lists revoked groups; push to a revoked group → `403 GROUP_ACCESS_REVOKED` per item (the phone purges and drops those outbox rows, with a notice).
- **Phone-side outbox states:** `queued → inflight → (acked → deleted) | (conflict → conflicts table) | (rejected → shown, deleted) | (network error → queued, backoff)`. A killed app finds `inflight` rows on boot and resends them with the same ids.

### 4.5 SQLite schema (phone)

```
meta(key TEXT PK, value TEXT)                                -- schema_version, user_id, membership_version, device_id
groups(id PK, name, base_currency, owner_id, version INT, my_role, updated_at)
members(group_id, user_id, display_name, active INT, PRIMARY KEY(group_id,user_id))
expenses(id PK, group_id, title, category, date TEXT, amount_minor INT, currency, rate_e9 INT NULL, rate_status,
         base_amount_minor INT NULL, payers_json, split_json, receipt_id NULL, note, created_by, created_at, updated_at,
         deleted_at NULL, version INT, field_versions_json, sync_state)   -- sync_state: synced|pending|conflict|rejected
  INDEX expenses_list ON expenses(group_id, date DESC, created_at DESC, id) WHERE deleted_at IS NULL
ledger(source_id, group_id, user_id, net_minor INT, PRIMARY KEY(source_id,user_id))   -- per-expense/settlement effect
balances(group_id, user_id, net_minor INT, PRIMARY KEY(group_id,user_id))            -- incremental (A16)
settlements(id PK, group_id, from_user, to_user, amount_minor, created_by, created_at, deleted_at, version, sync_state)
history(id PK, group_id, entity_id, actor_id, at, version, changes_json)
conflicts(id PK, entity_id, group_id, field, mine_json, theirs_json, server_version, created_at)
outbox(seq INTEGER PK AUTOINCREMENT, id TEXT UNIQUE, group_id, entity_id, type, payload_json, base_versions_json,
       state, attempts, last_error, created_at)
uploads(id PK, receipt_id, group_id, local_path, size, state, attempts, created_at)   -- queued|uploading|uploaded|attached|failed
pending_invite(code PK, created_at)
```

Migrations are numbered SQL files in `src/shared/db/migrations`, applied in a transaction at boot; rows read back are validated with zod.

### 4.6 Postgres schema

```
users(id uuid PK, email citext UNIQUE, password_hash, display_name, created_at)
devices(id uuid PK, user_id FK, platform, push_token, registered_at, last_seen_at, revoked_at)
refresh_tokens(id uuid PK, family_id, user_id, device_id, token_hash UNIQUE, parent_id, created_at, expires_at,
               rotated_at, revoked_at, revoke_reason)
groups(id uuid PK, name, base_currency char(3), owner_id, version bigint NOT NULL DEFAULT 0, created_at)
group_members(group_id, user_id, role, joined_at, removed_at, PRIMARY KEY(group_id,user_id))
user_membership_versions(user_id PK, version bigint)
invites(id PK, group_id, code_hash UNIQUE, created_by, expires_at, revoked_at)
expenses(id uuid PK, group_id, title, category, expense_date date, amount_minor bigint CHECK (>0 AND ≤1e12), currency char(3),
         rate_e9 bigint NULL, rate_date date NULL, rate_status ('fixed'|'pending'|'not_needed'), rate_fixed_at,
         base_amount_minor bigint NULL, split_mode, receipt_id NULL, note, created_by, created_at, updated_at,
         deleted_at, deleted_by, version bigint, field_versions jsonb)
expense_payers(expense_id, user_id, amount_minor bigint, PK(expense_id,user_id))
expense_split(expense_id, user_id, weight bigint NULL, exact_minor bigint NULL, share_minor bigint, PK(expense_id,user_id))
settlements(id uuid PK, group_id, from_user, to_user, amount_minor bigint CHECK (>0), created_by, created_at, deleted_at, version)
ledger_entries(group_id, source_type, source_id, user_id, net_minor bigint, PK(source_id,user_id))
   CONSTRAINT TRIGGER ledger_balanced DEFERRABLE INITIALLY DEFERRED: SUM(net_minor) per source_id = 0
member_balances(group_id, user_id, net_minor bigint, PK(group_id,user_id))
   CONSTRAINT TRIGGER group_balanced DEFERRABLE INITIALLY DEFERRED: SUM(net_minor) per group = 0
expense_history(id bigserial PK, group_id, expense_id, actor_id, at, version, changes jsonb)   -- trigger blocks UPDATE/DELETE
processed_mutations(mutation_id uuid PK, user_id, device_id, payload_hash bytea, result jsonb, created_at)
sync_conflicts(id PK, expense_id, field, winner jsonb, loser jsonb, loser_user_id, created_at, resolved_at)
rates_cache(currency_from, currency_to, rate_date date, rate_e9 bigint, PK(currency_from,currency_to,rate_date))
receipts(id uuid PK, group_id, uploader_id, object_key UNIQUE, status ('awaiting_upload'|'uploaded'|'verified'|'rejected'),
         size_bytes, expense_id NULL, created_at, attached_at, verified_at)
notification_events(id PK, group_id, expense_id, actor_id, recipient_user_id, share_minor, created_at,
                    UNIQUE(expense_id, recipient_user_id))
push_batches(id uuid PK, device_id, group_id, window_start timestamptz, due_at, status ('open'|'sending'|'sent'|'dropped'),
             attempts, sent_at, UNIQUE(device_id, group_id, window_start))
push_batch_events(batch_id, event_id, PRIMARY KEY(batch_id, event_id))
```

The money columns are `bigint` (minor units). Prisma maps them to `BigInt`, converted at the repo edge to `number` after a `Number.isSafeInteger` check (amounts ≤ 10^12 are safe; FX intermediate math stays BigInt).

### 4.7 Incremental balances strategy (perf #4)

See A16. On the phone, `saveExpense` runs one SQLite transaction: upsert the expense, compute the new per-member effect with `shared.money.effect(expense)`, read the old ledger rows for that source (≤ 20 rows), write `balances += new − old` for the touched users, replace the ledger rows, insert the outbox row. Then settle-up runs over ≤ 20 balances (microseconds). The query cache gets the new balances by invalidation. The server does the same inside the sync transaction, batched over all mutations. A rate arriving for a pending expense is "old effect = none, new effect = converted", so it uses the same path.

---

## 5. Environment variables

All in `.env.example` with comments and safe placeholders; `.env` is gitignored. Server apps parse them in `src/config/env.ts` (zod, fail fast, frozen). Sensitive variables have no default and are required.

| Name | Purpose | Sensitive | Default | Used by |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | runtime mode | no | `production` | api, worker, stubs |
| `LOG_LEVEL` | pino level | no | `info` | api, worker, stubs |
| `POSTGRES_USER` | db user | no | `kitty` | postgres, compose |
| `POSTGRES_PASSWORD` | db password | **yes** | — | postgres, compose |
| `POSTGRES_DB` | db name | no | `kitty` | postgres |
| `POSTGRES_HOST_PORT` | host port for tests/perf | no | `5432` | compose, tests |
| `DATABASE_URL` | Prisma/pg URL (contains the password) | **yes** | — | api, worker, tests, perf |
| `REDIS_PASSWORD` | Redis auth | **yes** | — | redis, compose |
| `REDIS_URL` | Redis URL (contains the password) | **yes** | — | api, worker, tests |
| `REDIS_HOST_PORT` | host port for tests | no | `6379` | compose |
| `MINIO_ROOT_USER` | MinIO admin user | **yes** | — | minio |
| `MINIO_ROOT_PASSWORD` | MinIO admin password | **yes** | — | minio |
| `S3_ENDPOINT` | internal S3 endpoint | no | `http://minio:9000` | api, worker |
| `S3_REGION` | S3 region | no | `us-east-1` | api, worker |
| `S3_BUCKET` | private receipts bucket | no | `receipts` | api, worker, nginx |
| `S3_ACCESS_KEY` | app S3 key (created at boot, least privilege) | **yes** | — | api, worker |
| `S3_SECRET_KEY` | app S3 secret | **yes** | — | api, worker |
| `PUBLIC_ORIGINS` | allowed public origins for presigned URLs and links (comma list) | no | `http://localhost:8080,http://10.0.2.2:8080` | api |
| `PUBLIC_WEB_ORIGIN` | origin used in invite links | no | `http://localhost:8080` | api |
| `CORS_ORIGINS` | CORS allowlist for web pages (`/docs`, `/i/`) | no | `http://localhost:8080` | api |
| `TRUSTED_PROXY_CIDRS` | proxies whose `X-Forwarded-For` is honored (nginx) | no | `172.16.0.0/12` | api |
| `NGINX_HOST_PORT` | public HTTP port | no | `8080` | compose, nginx |
| `API_PORT` | api listen port inside the container | no | `3000` | api |
| `API_REPLICAS` | api copies | no | `2` | compose |
| `WORKER_REPLICAS` | worker copies (2 in the push test) | no | `1` | compose |
| `JWT_ACCESS_SECRET` | HS256 secret for access tokens (≥ 32 bytes) | **yes** | — | api |
| `JWT_ACCESS_TTL_SEC` | access token lifetime | no | `600` | api |
| `REFRESH_TTL_DAYS` | refresh token lifetime | no | `30` | api |
| `REFRESH_TOKEN_PEPPER` | HMAC pepper for refresh/invite hashes | **yes** | — | api |
| `REFRESH_GRACE_MS` | parallel-refresh grace window (A9) | no | `10000` | api |
| `ARGON2_MEMORY_KIB` / `ARGON2_TIME_COST` / `ARGON2_PARALLELISM` | argon2id cost | no | `19456` / `2` / `1` | api |
| `BODY_LIMIT_BYTES` | JSON body limit | no | `1048576` | api, nginx |
| `SYNC_MAX_BATCH` | max mutations per push | no | `500` | api |
| `SYNC_PULL_LIMIT` | max entities per pull page | no | `10000` | api |
| `RL_LOGIN_IP_MAX` / `RL_LOGIN_IP_WINDOW_SEC` | login per real IP | no | `20` / `60` | api |
| `RL_LOGIN_EMAIL_MAX` / `RL_LOGIN_EMAIL_WINDOW_SEC` | login per email | no | `10` / `900` | api |
| `RL_REGISTER_IP_MAX` / `RL_REGISTER_IP_WINDOW_SEC` | register per IP | no | `10` / `3600` | api |
| `RL_REFRESH_IP_MAX` / `RL_REFRESH_IP_WINDOW_SEC` | refresh per IP | no | `60` / `60` | api |
| `RL_INVITE_IP_MAX` / `RL_INVITE_IP_WINDOW_SEC` | invite accept / fallback page per IP | no | `30` / `60` | api |
| `RL_SYNC_DEVICE_MAX` / `RL_SYNC_DEVICE_WINDOW_SEC` | sync per device | no | `120` / `60` | api |
| `RL_UPLOAD_USER_MAX` / `RL_UPLOAD_USER_WINDOW_SEC` | presign requests per account | no | `60` / `60` | api |
| `RATES_URL` | rates stub URL | no | `http://rates:4001` | api, worker |
| `RATES_PORT` | rates stub port | no | `4001` | rates |
| `RATES_ADMIN_ENABLED` | test-only outage/edit endpoint | no | `false` | rates |
| `PUSH_URL` | push stub URL | no | `http://push:4002` | worker |
| `PUSH_PORT` | push stub port | no | `4002` | push |
| `PUSH_STUB_API_KEY` | auth between worker and stub | **yes** | — | worker, push |
| `PUSH_GROUP_WINDOW_MS` | grouping window (A7) | no | `60000` | worker |
| `PUSH_MAX_ATTEMPTS` | send retries | no | `8` | worker |
| `RECEIPT_MAX_BYTES` | max receipt size | no | `409600` | api, worker |
| `RECEIPT_URL_TTL_SEC` | presigned GET lifetime | no | `300` | api |
| `RECEIPT_UPLOAD_TTL_SEC` | presigned POST lifetime | no | `300` | api |
| `ORPHAN_RECEIPT_TTL_HOURS` | sweep unattached uploads after | no | `24` | worker |
| `RECONCILE_INTERVAL_MS` | reconciler period | no | `15000` | worker |
| `RATE_RETRY_MAX_DELAY_MS` | pending-rate retry backoff cap | no | `300000` | worker |
| `WORKER_CONCURRENCY` | BullMQ concurrency | no | `8` | worker |
| `MIGRATE_ON_START` / `SEED_ON_START` | run migrations / seed in the entrypoint | no | `true` / `true` | api |
| `QUERY_COUNTER` | adds `X-Query-Count` (perf and tests only) | no | `false` | api |
| `ANDROID_CERT_SHA256` / `IOS_APP_ID` | values for `assetlinks.json` / AASA | no | placeholder | api |
| `TOXIPROXY_HOST_PORT` / `TOXIPROXY_API_PORT` | e2e proxy ports (profile `e2e`) | no | `18080` / `8474` | compose, tests, e2e |
| `TOXIPROXY_TEST_PORT_FIRST` / `TOXIPROXY_TEST_PORT_LAST` | host ports of the 9 test proxies | no | `18081` / `18089` | compose, adversarial tests |
| `COMPOSE_PROJECT_NAME` | compose project name; change it, and the host ports, to run a second checkout | no | `kitty` | compose |
| **perf/acceptance profile** `perf/.env.perf` | overrides: every `RL_*_MAX` ×100 (e.g. `RL_SYNC_DEVICE_MAX=100000`), `QUERY_COUNTER=true`, `RATES_ADMIN_ENABLED=true`, `SEED_ON_START=false` | no | — | `pnpm perf`, `pnpm acceptance:*` |
| `EXPO_PUBLIC_API_URL` | API base URL | no | `http://10.0.2.2:8080` | mobile |
| `EXPO_PUBLIC_WS_URL` | Socket.IO URL | no | `ws://10.0.2.2:8080` | mobile |
| `EXPO_PUBLIC_WEB_ORIGIN` | invite link host to recognize | no | `http://localhost:8080` | mobile |
| `EXPO_PUBLIC_APP_ENV` | `development` / `e2e` / `perf` / `release` | no | `development` | mobile |
| `EXPO_PUBLIC_PERF` | compile in the frame counter and perf marks | no | `0` | mobile |
| `EXPO_PUBLIC_SYNC_PUSH_BATCH` | client batch size (A18) | no | `200` | mobile |

`ANDROID_HOME`, `JAVA_HOME` are machine settings read only by the Node build scripts (they are not app config).

---

## 6. Threat model

**Assets:** money correctness (amounts, shares, balances, rates); group data (expenses, members, history); receipt images (can contain personal data); tokens (access, refresh, invite codes, device push tokens); passwords.

**Attackers:** (a) another registered user; (b) a removed member who still has the app and tokens; (c) a malicious client sending crafted sync batches; (d) a replaying or dropping network; (e) a thief with a stolen refresh token; (f) someone who can read device logs or a backup; (g) an anonymous internet client (login flooding, spoofed headers, malformed input).

| # | Abuse case | Mitigation | Test |
| --- | --- | --- | --- |
| T1 | Credential stuffing / login flood from one IP | Redis limiter per real IP and per email; generic error | `adv/ratelimit.adv.test.ts` (X → 429 + `Retry-After`; Y, Z stay 2xx) |
| T2 | Spoofed `X-Forwarded-For` to bypass the limit or lock a victim out | nginx overwrites XFF with `$remote_addr`; api trusts XFF only from `TRUSTED_PROXY_CIDRS` | `ratelimit.adv` (spoof via nginx and directly to api) |
| T3 | Limit bypass through two api copies / parallel burst | atomic Lua counter shared in Redis | `ratelimit.adv` (`burst` 50 across both copies ≤ limit) |
| T4 | Carrier NAT: 200 legit devices behind one IP | authenticated traffic keyed by device/account | `adv/nat.adv.test.ts` (200 devices one IP, perf profile, no 429) + P10 |
| T5 | Email enumeration | the same error and comparable timing for unknown email / wrong password (dummy argon2 verify) | `adv/auth.adv.test.ts` |
| T6 | JWT tampering: `alg:none`, other secret, expired, modified claims | `jose` with algorithms pinned to HS256, exp checked | `adv/tokens.adv.test.ts` |
| T7 | Stolen refresh token reused after rotation | family revocation; grace only for the same device ≤ 10 s | `tokens.adv` (reuse → whole family 401; agreed parallel case → no logout) |
| T8 | IDOR: read/change another group's group, expense, settlement, member, invite, receipt by id | membership guard on every route; repo queries always filter by membership | `adv/access.adv.test.ts` (route-table sweep: every protected route 401 without token, 403/404 for non-member) |
| T9 | Crafted sync batch into a foreign group, or pull of a foreign group | per-item group authorization in the batch; pull only for memberships | `access.adv` (sync IDOR), `adv/sync-crafted.adv.test.ts` |
| T10 | Mass assignment: `createdBy`, `version`, `rate`, `baseAmount`, a non-member payer/participant | `.strict()` zod; server sets authoritative fields; payers/participants must be active members | `sync-crafted.adv` |
| T11 | Forged or stale `baseVersions` to overwrite silently | the version check makes a conflict, not an overwrite; versions above the current one → `VERSION_INVALID` | `adv/money-sync.adv.test.ts` |
| T12 | Same idempotency key with another payload | payload hash compare → `IDEMPOTENCY_KEY_REUSED`, nothing written | `adv/exactly-once.adv.test.ts` |
| T13 | Replay / dropped response / duplicate parallel sends | `processed_mutations` in the same tx, PK | `exactly-once.adv` (Toxiproxy, 10× parallel to both copies) |
| T14 | Removed member keeps syncing, listening on sockets, opening receipt URLs, getting pushes | immediate 403, socketsLeave on every copy, push re-check at send, no new presigns, 5 min TTL | `access.adv`, `realtime.adv`, `push.adv`, `receipts.adv` |
| T15 | Socket: unauthenticated connect, join a foreign room | handshake auth; server-side joins only | `adv/realtime.adv.test.ts` |
| T16 | Upload abuse: non-image, > 400 KB, EXIF/GPS, other key or content type, never attached | POST policy (size, type, key); worker verifies and strips; sweep | `wk/test/receipts.adv.test.ts` (checks the stored object bytes) |
| T17 | Foreign receipt by URL or id | membership check before presign; private bucket; nginx doesn't list buckets | `receipts.adv` (anonymous GET → 403; foreign id → 404) |
| T18 | Push to a logged-out device or a removed member | unregister before local clear; re-check at send | `tokens.adv -t logout`, `push.adv` |
| T19 | Duplicate pushes via retries / two workers / kill -9 | unique delivery per batch, SKIP LOCKED claim, stub idempotency | `wk/test/push.adv.test.ts`, `wk/test/jobs.adv.test.ts` |
| T20 | Malformed input: bad JSON, 413, wrong content type, `__proto__`, unknown fields, huge batch, bad currency/date, SQL injection, NaN/float/negative/huge amounts | zod at the boundary, body and content-type limits, parameterized SQL, global filter | `adv/input.adv.test.ts` (table per endpoint group; every error matches the shared schema; no 500, stack or SQL) |
| T21 | Token leakage to logs, AsyncStorage, deep links | pino redaction by key; no tokens in URLs; SecureStore only; lint ban | `adv/logs.adv.test.ts`; `scripts/grep-logcat.mjs`; Jest `secure-store` |
| T22 | Malicious deep links / push payloads (`kitty://group/../`, script, foreign ids) | zod-parsed routes; unknown → safe screen; foreign → "no access" | `mob/src/app/deep-links/parse.test.ts` |
| T23 | Invite brute force / leaked invite | 256-bit codes, hashed, expiry, revocation, rate limit by IP | `adv/invites.adv.test.ts` |
| T24 | Redis wiped mid-operation | Postgres is the truth; reconciler; limiter fallback | `adv/sync-access.adv.test.ts` |

---

## 7. Test plan

**Unit and property (Vitest, `packages/shared`, `domain/` folders):** split (all modes, 1 kopeck among 3, max amount, zero-weight members, shuffled order), FX conversion vs a BigInt reference, balances full and incremental (random op sequences), settle-up (sum, `n−1` bound, determinism), merge rules (commutativity over sync orders), protocol schemas (strictness), formatMoney, sync engine core on `node:sqlite` (outbox atomicity, kill between send and ack, batching, purge). fast-check with ≥ 5 000 runs on the money properties and a fixed seed printed on failure.

**Mobile (Jest + RNTL):** golden vectors; `model/` and `lib/` of every slice; add-expense form in each split mode; offline boot from SQLite; conflict view choice; deleted notice; deep link parsing (malformed → safe screen); push response handling (cold start); secure-store usage (no token in SQLite or logs); purge on revocation; receipt compression loop; iOS code paths with `Platform.OS = 'ios'`.

**Integration (Vitest + real Postgres/Redis/MinIO, api on an ephemeral port):** auth, groups, invites (and the fallback page), expenses, settlements, history, sync push/pull, FX fixing, receipts presign/verify, seed, `/docs`, OpenAPI errors.

**Adversarial suite (`pnpm test:adv`, real stack, `apps/api/test/attacker` harness):** every case in the skill. Concrete scenarios:

- lost response after commit (Toxiproxy `limit_data`/close after the request) + 3 retries → 1 expense, identical response;
- `device.kill()` between send and ack → restart → 1 expense;
- the same mutation 10× in parallel to api#1 and api#2 → 1 row; same key different payload → `IDEMPOTENCY_KEY_REUSED`;
- 1 invalid among 50 → 49 applied once, 1 rejected with a code, retry doubles nothing;
- settle-up double tap and two phones → 1 settlement (20 iterations);
- 500 offline changes → ≤ 5 requests and a constant query count (1/10/100/500);
- conflict matrix (different fields, same field, edit vs delete, forged version) in both sync orders;
- FX D vs D+1, stub value changed, stub outage → pending → fixed;
- route sweep, IDOR by id and by sync, removed member (403, purge, sockets on both copies, pushes queued before removal dropped, presigns refused);
- tokens (tampered, `alg:none`, expired, wrong secret, reuse, grace case, logout → 0 pushes);
- limiter (flood X / Y,Z fine, spoofed XFF, burst across copies, 200 devices one host);
- receipts (foreign, non-image, 500 KB, EXIF/GPS stripped, wrong key/content type, retried attach, orphan sweep, bucket and cache empty after the suite);
- jobs (2 workers + retries, kill -9 mid-send, FLUSHALL with pending jobs, grouping 4/5/6 and window edges);
- input table per endpoint group;
- log grep (api, worker, nginx; logcat in e2e);
- every write-path test ends with `assertMoney(groupId)`; race tests loop 20×.
  Results go to `docs/SECURITY-TESTS.md`, and bugs found to `docs/BUGS_FOUND.md`.

**Mutation check (B9, recorded in SECURITY-TESTS.md):** disable in turn: the membership guard, one zod validator (`amount` int), the `processed_mutations` PK, the version check, refresh reuse detection, the `push_batches` unique constraint, the rate limiter. Run the matching tests, which must fail, then restore. Script: `scripts/mutation-check.mjs` applies a patch, runs the targeted tests, expects failure, reverts.

**Maestro:** M1–M6 on Android locally (`pnpm e2e:android`) and in CI; on iOS in CI (`pnpm e2e:ios`).

**a11y/theme screenshot check:** M6 (A14).

**Perf:** `pnpm perf` (§1.7).

**Acceptance checks:** see §1.11 for automated/scripted/manual and commands. `pnpm acceptance` runs every scripted one in sequence and writes `docs/acceptance/results.md`.

---

## 8. Commit plan

Every commit: `pnpm verify` green locally (typecheck, lint, openapi:check from B4, unit, integration, adversarial from B5, build), `act` for the Linux CI jobs, with its tests included. Conventional Commits; the body lists contents and what the tests prove.

| # | Commit | Contents |
| --- | --- | --- |
| B1 | `chore: scaffold workspace, compose, stubs and CI` | pnpm workspace, tsconfig/eslint/prettier, app skeletons (Expo dev-client app with the router root at `apps/mobile/app` and `src/` FSD folders, verified that `src/app` isn't read as routes; Nest api and worker hello with `env.ts`), `packages/shared` skeleton, `.env.example`, `docker-compose.yml` (postgres, redis, api×2, nginx, worker, minio, rates, push; toxiproxy under profile `e2e`), nginx config, both stubs working with tests, `infra/emulator` scripts, `.github/workflows/ci.yml` (install, typecheck, lint, unit, compose build), `pnpm smoke` (health through nginx) |
| B2 | `feat(shared): money, fx, balances, settle-up, merge rules and sync protocol` | schemas, error codes, split, FX, full + incremental balances, settle-up, format, merge, protocol types, sync engine core + `node:sqlite` adapter for tests, golden vectors, property tests |
| B3 | `feat(db): schema, constraints and seed` | Prisma schema, raw SQL migrations (deferred balance triggers, append-only history, unique idempotency and delivery), entrypoint migrate + seed under advisory lock, seed (5/3/100, three currencies), constraint tests |
| B4 | `feat(api): auth, groups, invites, access, errors, OpenAPI client, rate limits` | argon2id, JWT access, refresh rotation with family revocation and grace, devices, logout; groups, members, invites + fallback page + assetlinks/AASA; membership guard; error filter and schema; OpenAPI script + orval client into mobile + CI diff check; Redis limiter with fallback; integration + first adversarial tests (tokens, limiter, access sweep, input) |
| B5 | `feat(sync): batched push/pull, idempotency, conflicts, FX fixing, realtime` | sync push/pull, processed_mutations, versions and field merge, tombstones, revocations, settlements with deterministic ids, history, FX fixing via the stub, Socket.IO + Redis adapter, nginx websocket upstream for both copies; attacker harness (client, device, net, burst, socket, assertMoney); adversarial exactly-once, conflicts, fx, sync IDOR, realtime, redis loss, catch-up query count |
| B6 | `feat(worker): pushes, receipts, rates, reconciler and sweep` | push outbox + batching + send, receipt presign (api) + verification + EXIF strip, pending-rate job, reconciler, orphan sweep; seed receipts uploaded; worker tests (2 workers, kill -9, FLUSHALL, grouping edges, push access) |
| B7 | `feat(mobile): foundation, local db, auth, deep links and sync engine` | dev build (`pnpm android`, `pnpm android:release`, `pnpm ios`, `pnpm ios:release`), FSD + boundaries lint, op-sqlite + migrations, secure store, auth flows, expo-router + deep links (invite, expense), sync engine adapter (NetInfo, socket, triggers), offline boot, purge; Jest |
| B8 | `feat(mobile): expenses, balances, settle-up, conflicts, receipts, pushes, a11y` | expense form (all split modes, multi-payer), list (FlashList), edit/delete, history, balances + who-pays-whom, settle up, conflict screen, deleted notice, receipts (compress, background-upload module, cache cleanup), push handling (cold start), logout, theme tokens + dark mode, 320 pt + large font; Jest |
| B9 | `test(e2e): adversarial suite completion, Maestro flows and CI jobs` | remaining adversarial cases, `docs/SECURITY-TESTS.md`, mutation check script + results, Maestro M1–M6, two-phone orchestration, logcat grep, CI jobs `adversarial`, `android-release`, `e2e-android`, `ios` |
| B10 | `perf: pnpm perf runner, emulator profile and baseline` | `perf/` runner, datagen (≤ 10 s), P1–P10 scenarios, in-app perf marks and JS frame counter (perf builds only), Flashlight, results JSON, the measured **before** numbers in the commit body and README journal (budgets may fail here; that's the point of the baseline) |
| B11.n | `perf(<area>): <one optimization>` | one change each, with before/after from `pnpm perf`, the tool that found the bottleneck, the cost. Likely candidates (decided only after measuring): compact pull encoding + gzip (P5), list row memoization / FlashList sizing (P3), SQLite indexes and a precomputed list query (P2), lazy route loading / startup work deferral (P1), batched SQLite writes on pull (P5/P6), image pipeline downscale-on-decode (P7), ABI splits + R8 + resource shrinking (P9), Postgres `EXPLAIN ANALYZE` indexes / statement batching (P10). Reverted attempts are logged. |
| B12 | `docs: README, acceptance run and final checks` | README (every section, state tables, decisions, journal = history), `pnpm acceptance` results in plan.md, `scripts/verify-history.mjs` over all commits, final checklist |

### 8.1 Branch, push and CI workflow (user instruction, 2026-12-03)

1. Block `n` is committed on branch `dev<n>`, created from the previous block's tip (`dev1` from the root).
2. `git push -u origin dev<n>`; the CI workflow triggers on `push` to `dev*` and `main`.
3. A background watcher (`gh run watch <id> --exit-status`, run with `run_in_background`) reports the result. I don't wait for it; I start the next block.
4. Green: `git push origin <sha>:main` (fast-forward only, never force). `main` moves in commit order. A block is merged only after every earlier block is merged.
5. Red: read the logs (`gh run view --log-failed`), fix on `dev<n>` with a `fix(ci): …` commit (it gets its own CI run), push, watch again, then rebase the in-progress branch onto the fix.
6. `main` only advances to a commit whose own CI run is green. Every pushed commit has a CI run; a red one stays in history together with the fix that follows it. Run ids are recorded in the checklist below.

---

## 9. Progress checklist

- [x] Phase 0: machine probed, tools installed (JDK 17, Android SDK, API 35 image, Maestro), AVD boot verified (`-gpu guest`)
- [x] Phase 0: plan.md written
- [x] Plan approved (2026-12-03), with the branch/push/CI workflow in §8.1
- [x] B1 scaffold, compose, stubs, CI (branch dev1; CI run 47102471804 red, fix d50a6d3 green and merged to main)
- [x] B2 shared: money, FX, balances, settle-up, merge, protocol, engine core (branch dev2, CI green, merged)
- [x] B3 db schema, constraints, seed (branch dev3, CI green, merged)
- [x] B4 api core: auth, groups, invites, access, errors, OpenAPI client, limiter (branch dev4)
- [x] B5 sync and realtime (CI run 47109177233 green, merged)
- [x] B6 worker: pushes, receipts, rates, reconciler, sweep
- [x] B7 mobile foundation
- [x] B8 mobile features
- [ ] B9 adversarial completion, Maestro, CI e2e jobs, mutation check
- [x] B10 perf runner + baseline numbers (9d61249)
- [ ] B11 optimizations (one commit each; list filled in as they land)
  - [x] P5 pull applied in a constant number of SQLite statements (8c57086): 35.5 s -> 5.3 s, still over 4 s
  - [x] P6 push answers settled in a constant number of statements (9bddf2e): 9.2 s -> 4.5 s
  - [x] P9 compressed native libraries (97e0cb9): 32.2 MB -> 16.3 MB, passes
  - [x] P6 WAL, body timeout, abort and quick retry on network back (498f6a0): 3.6 s / 4.0 s, JS 52 fps, passes
  - [x] P4 table-scoped refresh, background lane, grouped settlement counts (2393f6d): 32-37 ms p50, p95 46-61 ms (at the 50 ms edge)
  - [x] P10 pull through the (group_id, version) index (228e94f): 5.1 s / 11.5 s -> 1.2-1.5 s / 4.1-4.3 s, still far over 100 ms
  - [x] P10 plain pg on the sync path, push in 5 statements, pull in 1, snapshot from the batch, set-based fan-out, unawaited enqueue, lighter health checks: 3.0 s / 10.5 s -> 1.8 s / 5.3 s back to back; still a measured miss (A80)
  - [ ] P5 next: ~3 s of JavaScript after the pull arrives (JSON parse and validation on Hermes), not yet profiled.
  - [x] P4 sync after the refresh, closing form not refreshed, lists 100 ms after the small queries: 36.6 ms p50, 44.3 ms p95, passes
- CI: the built iOS apps and Android APKs are cached by the Expo native fingerprint; a JS-only commit rebuilds the bundle and puts it into them (iOS build step 31 min -> 49 s, Android 12 min -> 24 s). Caches are branch-scoped, so CI pushes go to dev22. One iOS build for both app copies (iOS build 54 -> 25 min). ccache was tried on both platforms and rolled back: on Android the build failed under it, on iOS it cached nothing (0 bytes after a full build) and cost 2 min to install. e2e: the iOS password field is not a secure field in e2e builds (iOS 26 offered to save it in a system sheet that covered the app); on Android CI the launcher is switched off (its ANR dialog covered the app).
- [ ] B12 README, acceptance run, final verification
- [ ] Acceptance A1–A15 results recorded (§1.11)
- [ ] Mutation check recorded
- [ ] Working tree clean
