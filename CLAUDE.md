# CLAUDE.md — standing rules for this repo

## Priority order (highest wins)
1. `ASSIGNMENT.md`: every requirement, no exceptions. It is written in Russian. Everything else in the repo is in English: code, comments, commits, plan.md, README and docs.
2. Approved `plan.md`.
3. This file.
4. Your own defaults.

If two levels conflict, follow the higher one and log the conflict in plan.md → "Deviations".

## Dev machine
Fedora Linux laptop with no Mac.
- **Android:** emulator with KVM, on the x86_64 Pixel 7 API 35 image from `infra/emulator`. Perf runs here.
- **iOS:** builds and Maestro iOS runs only on the CI macOS runner, as the assignment allows. Keep the iOS code paths covered by Jest so they don't go untested locally.
- **Docker:** Docker Desktop for Linux, set to 4 CPU and 8 GB in Settings → Resources, exactly the assignment's server perf setup. Use the `desktop-linux` docker context, never Docker Engine or podman. Every docker command, test and `pnpm perf` runs against Docker Desktop. Phase 0 checks this with `docker context show` and `docker info` (CPUs, total memory).
- **Fedora specifics:**
  - Docker Desktop and the Android emulator both run on KVM, so the user must be in the `kvm` group.
  - Docker Desktop shares host folders through its VM. Keep bind mounts to a minimum: use config files and named volumes, not the source tree. Check `docker compose up --build` from a clean clone.
  - Published ports are on the host's `localhost`, and the emulator reaches them at `10.0.2.2`.
  - Scripts must work on both Linux and macOS: no GNU-only `sed -i` or `readlink -f`, and no hardcoded paths. Write cross-platform scripts in Node.

## Stack rule: the assignment decides the stack
Every technology this file names that the assignment does not name is a DEFAULT, not a requirement. If the assignment forbids, replaces or omits it, don't use it. Remove its folder, env vars, compose service, CI job and tests, and log the change in plan.md → Deviations. If the removed part had a job, do that job with something the assignment allows, behind a small interface, with the same guarantees and the same tests. Leave no dead config, unused dependencies or empty folders behind.

## What this system is
An offline-first mobile app. Postgres is the only source of truth. Each phone holds a SQLite replica of its groups plus a durable outbox of pending changes. The server is the only place that decides order, versions, FX rates and access. The phone and the server share one implementation of money math, merging and the sync protocol (`packages/shared`), so they cannot drift apart.

## Paradigm
- **Classes only for NestJS constructs**: modules, controllers, providers/services, guards, interceptors, pipes, filters, gateways and DTO classes generated from zod. Keep them thin: they wire dependencies and delegate to pure functions. No business logic in a class body.
- **Everything else is functional**: no `class`, no `this`, no inheritance. React components and hooks are functions, and there are no class components. Use pure functions, immutable data (`readonly`, `as const`, spread instead of mutation) and composition.
- Side effects live at the edges: db, SQLite, Redis, HTTP, socket, file system, camera, clock, random, UUID. Inject them as parameters or through factories `createX(deps) => ({ ... })`. Never import a singleton inside a pure function.
- Expected failures are values (`Result<T, E>`). Throw only for programmer errors and unexpected states.
- Named exports only. No default exports and no barrel files that re-export whole folders, except FSD public APIs (`index.ts` of a slice). **Exception:** expo-router route files (`_layout.tsx`, `index.tsx`, `[id].tsx`, `+not-found.tsx`, and so on) and tool config files that need a default export (`app.config.ts`, `babel.config.js`, `metro.config.js`, `jest.config.ts`, `eslint.config.js`, and so on). Keep route files as thin wrappers around named exports from `src/pages`. Don't log this as a deviation.
- TypeScript `strict` everywhere. No `any`. No `@ts-ignore` without a one-line reason. No non-null `!`. Validate every external input with zod at the boundary and infer types from the schemas. External input includes HTTP bodies, socket payloads, deep-link and push payloads, SQLite rows read back after a migration, and env.

## Mobile: Feature-Sliced Design on React Native (strict)
```
apps/mobile/
  app/            expo-router route files only; each one is a thin default export of a page from src/pages
  src/
    app/          providers (db, query client, auth, theme), boot sequence, deep-link and push wiring
    pages/        screen-level composition, one per route
    widgets/      large blocks: expense list, balances panel, settle-up list, conflict view, history
    features/     user actions: sign-in, create-group, invite, add/edit/delete-expense, settle-up,
                  resolve-conflict, attach-receipt
    entities/     group, member, expense, balance, receipt, rate: types, local repo queries, small UI
    shared/       ui kit, theme tokens, generated API client, SQLite client + migrations,
                  sync adapter, secure storage, logger, config. No business logic.
```
- A layer may import only from layers below it. Never import sideways between slices on the same layer. Import a slice only through its `index.ts`. Segments: `ui/`, `model/`, `api/`, `lib/`, `config/`.
- Enforce the layers with `eslint-plugin-boundaries` (or `steiger`), and make violations fail lint.
- expo-router and FSD both want an `app` folder. Routes live in `apps/mobile/app/`, and FSD lives in `apps/mobile/src/`. Set the router root explicitly so `src/app` is never read as routes, and verify this in the first scaffold commit.
- UI holds no business rules. Rules live in pure functions in `model/` or `lib/`, or in `packages/shared`.
- **Local-first:** screens read only from SQLite. The network is reached only through the sync engine, never from a screen. TanStack Query caches local queries and is invalidated by db change events, and the UI never waits on the network.
- Forms use React Hook Form with the zod schemas from `packages/shared`. Lists use FlashList with stable keys and memoized rows, with no heavy work in render. Animations use Reanimated on the UI thread.
- Layout survives a 320 pt width, the largest system font and dark theme. Use no fixed heights on text containers and no hard-coded colors outside theme tokens.
- No AsyncStorage anywhere: SQLite holds data and expo-secure-store holds tokens. Ban the import with lint.
- The API client is generated from OpenAPI into `src/shared/api/generated` by a script. Never edit it by hand.

## Backend structure (`apps/api` and `apps/worker`)
```
apps/api/src/
  config/env.ts        zod-parsed env, the only reader of process.env
  main.ts, app.module.ts
  modules/<domain>/    auth, groups, members, invites, expenses, settlements, sync, receipts, rates, realtime
    <domain>.module.ts | .controller.ts | .service.ts | .gateway.ts   (Nest classes, thin)
    domain/            pure business logic, no framework imports
    dto/               zod schemas (from packages/shared) + generated DTO classes
    repo/              data access: Prisma, plus raw SQL where locks or constraints matter
    *.spec.ts          tests next to the code
  common/              guards, filters, interceptors, pipes, error schema
  infra/               prisma, redis, minio, bullmq factories
```
The worker uses the same shape with `modules/<job>/` (push, receipts, rates, reconcile, cleanup). One folder per responsibility. Keep a file to one reason to change and under about 200 lines. Business rules in `domain/` must be testable without Nest, a db or Redis.

## Repo layout
```
apps/mobile  apps/api  apps/worker
packages/shared     zod schemas, error codes, money split, FX math, balances (full and incremental),
                    settle-up, sync protocol types, merge/conflict rules, client sync engine core.
                    Pure TS: no IO and no Node or React Native APIs, so it runs identically on Node and Hermes.
infra/nginx         load balancer for the two api copies (HTTP + websocket)
infra/stubs/rates   fixed FX table by date
infra/stubs/push    APNs/FCM stand-in: records sends, shows them on a page
infra/emulator      AVD profile (Pixel 7, API 35, 4 cores, 4 GB) + a script that creates it
infra/toxiproxy     network faults for e2e, perf and acceptance (cut, latency, reset)
.maestro/           e2e flows for iOS and Android
perf/               `pnpm perf` runner, scenarios, budgets, results
docs/               BUGS_FOUND.md, SECURITY-TESTS.md, perf results
docker-compose.yml  .env.example  plan.md  CLAUDE.md  ASSIGNMENT.md  README.md
```
Defaults, used ONLY where the assignment is silent: pnpm workspaces, expo-router, op-sqlite or expo-sqlite (pick one in the plan), fast-check for property tests, orval or openapi-typescript for the client, Toxiproxy for network faults, GitHub Actions. Log each default you use as an assumption.

### Known integration points (solve them, don't work around them)
- **OpenAPI from zod:** schemas live in `packages/shared`. Use `nestjs-zod` (or an equivalent) so DTO classes are generated from them. A script writes `openapi.json` without a running server, and the mobile client is generated from that file. Every endpoint declares the one shared error schema with a stable `code`. Don't write a response type by hand.
- **Vitest + Nest decorators:** use `unplugin-swc` in the api and worker Vitest configs.
- **pnpm + Metro:** use Expo's monorepo support. If resolution breaks, set `node-linker=hoisted` and log it.
- **New Architecture:** check that every native library supports it before adding it.
- **Socket.IO behind nginx with two copies:** use the websocket transport only, or sticky sessions, with the Redis adapter. Decide which in the plan.
- **Offline in Maestro:** Android has `setAirplaneMode`, and the iOS simulator has no airplane mode. Route e2e builds through Toxiproxy and cut the network from the flow on both platforms. Use the same tool for "network with drops".
- **Push e2e:** on iOS use `xcrun simctl push`; on Android open the same deep link through `adb`.
- **Release builds:** measure perf on a release build for the emulator's ABI, and measure APK size on the arm64 split. Both use the same release config. JS FPS in release needs a small in-app frame counter, compiled only into perf builds and readable through logcat.
- **BigInt:** use it where a product can exceed 2^53 (FX conversion). Hermes supports it, and you must prove it with a test.

## Money, FX and data rules
- Postgres is the source of truth. Redis holds only disposable state (queues, socket adapter, limiter counters). Losing all of Redis loses no expense, settlement, push or rate. Prove it with a test.
- Money is integer minor units, everywhere: db, SQLite, JSON and UI state. No float, including in FX: store rates as scaled integers and convert with integer arithmetic. Reject non-integer amounts at the boundary.
- One split function in `packages/shared`. Shares always sum exactly to the amount. The leftover kopeck goes by one deterministic rule that doesn't depend on input order, documented in the README. Settle-up is deterministic. Minimal transfers is NP-hard, so pick an algorithm in the plan and document its guarantee.
- Every expense and settlement yields balanced per-member entries (debits = credits), so group balances always sum to 0. Enforce this with a DB constraint or a deferred constraint trigger, and check it after every test scenario.
- Expense history is append-only (who changed what, when, old and new value).
- FX: the server fixes the rate for the **expense date** on first calculation, stores it on the expense, and never changes it. An expense created offline in a foreign currency is "rate pending" until then. Its balance effect is resolved when the rate arrives, the same way on every device.
- Use raw SQL with explicit locks or constraints wherever Prisma alone can't guarantee correctness: idempotency keys (unique), version checks, the double settlement and the balance invariant. Every state change is idempotent and safe to retry.

## Sync rules
- Ids are client-generated (UUIDv7). Every mutation carries an idempotency key. The server records processed keys and their results in the same transaction as the change. A replay returns the stored result. The same key with a different payload is an error.
- The outbox lives in SQLite and is written in the same transaction as the local change. A change is removed only after the server acknowledges it. Killing the app at any point loses nothing and duplicates nothing.
- Push sends batches. Pull uses a server-assigned monotonic cursor ("changes after N") and returns tombstones and access revocations. The number of SQL queries per sync does not grow with the number of changes in it: batch statements, and count them in a test.
- Conflicts: use per-field versions. Edits to different fields merge. A same-field conflict is stored and shown to the person, never resolved silently. Delete wins over edit, and the editor is told. The final state is identical whatever order the devices sync in.
- Removing a member is immediate. The server refuses, sockets leave the room on every api copy, queued pushes for that member are dropped, and the next pull tells the phone to purge the group.

## Jobs, pushes, files
- Jobs are idempotent. Processing one job twice, or on two workers at once, has the same effect as once. Pushes go through a Postgres outbox, with a unique delivery row per (event, device). BullMQ only carries the work.
- A reconciler rebuilds pending jobs from Postgres after Redis loss.
- Grouping: several events in one group within a window become one push, as the assignment defines it.
- Logout unregisters the device's push token on the server before local data is cleared.
- Receipts: the MinIO bucket is private. The server checks membership and issues short-lived presigned URLs. The worker verifies each upload (type, size ≤ 400 KB, no EXIF or GPS) and rejects or re-encodes it. Nothing leaks or is left behind: unattached uploads are swept, temporary files are deleted on the phone after upload, and a test lists the bucket and the app's cache dir after the suite.

## Performance
- Measure first. Build the straightforward version, commit it with `pnpm perf` results, then optimize one change per commit, with before and after numbers in the commit body and in the README journal. Log failed optimizations as reverted.
- Name the tool that found each bottleneck: Hermes profile, React DevTools Profiler, Perfetto/systrace or `EXPLAIN ANALYZE`.
- Never invent or estimate a number. If a measurement can't run on this machine, say where it runs and mark it pending.

## Environment
- `.env.example` lists EVERY variable with a comment and a safe placeholder. It is committed. `.env` is gitignored and is copied from the example. docker compose, tests and perf read the same `.env`.
- `apps/api`, `apps/worker` and the stubs each have `src/config/env.ts`: a zod schema, `safeParse(process.env)`, a readable error and exit on failure. Give defaults only to non-sensitive variables. Secrets are required. Export one typed `Object.freeze`d `env`. Nothing else touches `process.env`.
- Mobile: only `EXPO_PUBLIC_*` values reach the bundle, so the app has no secrets. `src/shared/config/env.ts` reads each variable by its static name (Expo inlines them), validates them with zod and exports a frozen object.

## Security baseline
- Passwords use argon2id. Access tokens are short-lived. The refresh token rotates, and reusing an old one revokes the whole family. Decide in the plan how two legitimate parallel refreshes from one app are handled, so they don't log the person out.
- Tokens live only in Keychain/Keystore (expo-secure-store). They are never in AsyncStorage, SQLite, logs, crash reports, deep links or analytics. The logger redacts by key name, and a test greps api, worker and nginx logs and `adb logcat` for tokens and passwords.
- Use constant-time comparisons for secrets and generic auth errors, so the API doesn't reveal which emails exist. Invite codes are long and random and can be revoked.
- Parameterized queries only. Set strict body-size and content-type limits and Helmet-style headers. CORS is needed only for the web pages (`/docs`, the invite fallback) and uses an allowlist from env.
- Every error uses the shared schema with a stable code. Never return a bare 500, a stack trace or SQL.

### Rate limiting (the assignment puts limits in Redis)
- Every limit and window is an env variable. The perf and acceptance profiles set them loose enough that the scenarios never trip: 200 devices syncing at once from one host, 500-change catch-ups, retries.
- Key unauthenticated endpoints (login, register, refresh, invite accept) by the **real client IP**, and by email where relevant. Key authenticated traffic (sync, uploads) by account or device, **never by IP alone**: mobile users share carrier NAT.
- Use atomic Redis operations (Lua or INCR+EXPIRE) so the limit is shared across both api copies. Honor `X-Forwarded-For` only from nginx, so a spoofed header changes nothing.
- Document fail-open or fail-closed per endpoint when Redis is down. Data correctness never depends on the limiter.
- Never log secrets, tokens or passwords.

## Testing philosophy
Tests exist to find bugs. A test that can't fail is worthless.
- **Unit:** pure functions in `packages/shared` and `domain/`, with edge cases, boundaries and fast-check properties over thousands of cases (Vitest). Mobile `model/` and `lib/` and the key feature flows use Jest + React Native Testing Library.
- **Integration:** Nest against real Postgres, Redis and MinIO (Vitest). Never mock the db, Redis, BullMQ or S3.
- **Adversarial:** a real server, a real network and a real malicious client. Follow `.claude/skills/adversarial-testing/SKILL.md`. This is required for auth, access, sync, money, rate limits, uploads, pushes and input.
- **Phone = server:** seeded golden vectors from the shared implementation are checked by the server tests and the mobile Jest suite, and on Hermes in a release build if you can automate it. Log the decision.
- **E2E:** Maestro on the iOS simulator and the Android emulator, with every flow the assignment lists plus the 320 pt, large-font and dark-theme check (screenshots).
- **Mutation check:** after writing security and correctness tests, disable the protection, confirm the test fails, and restore it.
- No `.skip`, `.only` or sleeps. Poll with timeouts and use an injectable clock. Tests are deterministic and parallel-safe, and each one creates its own data.

## CI (the assignment requires CI on every commit)
- Create `.github/workflows/ci.yml` in the FIRST commit, and keep every later commit green.
- Jobs: install with a frozen lockfile, typecheck, lint (including the boundary and no-AsyncStorage rules), regenerate `openapi.json` and the client and fail on any diff (`git diff --exit-code`), unit tests, integration and adversarial tests with real Postgres, Redis and MinIO services, build the api and worker images, build the Android release on Linux, and run Maestro on an Android emulator (Linux, KVM) and on an iOS simulator (macOS runner) once those parts exist.
- Run the same commands locally before each commit. If a job can't run here (for example iOS on Linux), say so in the commit body and plan.md.

## Git
- Never push. The history shows the stages of work. Commit only complete blocks from the plan.md commit plan: about 11 block commits, plus one commit per performance optimization. Each commit builds and is green.
- Before every commit, typecheck, lint, test and build pass, and the working tree contains only that block.
- Use Conventional Commits, for example `feat(sync): batched push with idempotency keys`. The body lists what the block contains and what its tests prove. Perf commits include their before and after numbers.
- Never commit `.env`, secrets, keystores, build outputs or `node_modules`.

## Working rules
- Run it. Never claim something works without executing it and reading the output.
- After the plan is approved, don't ask questions. Decide, log the decision in plan.md "Assumptions" and continue. Stop only for a true blocker.
- Missing hardware (no Mac, no KVM) is not a blocker. Build everything, run what you can, and mark the rest "pending: <where> — <exact command>".
- Don't stop after a commit. Update the plan.md checklist and continue to the next block until the finish line is met.
- Don't skip, stub or leave TODOs for any assignment requirement. No `console.log`, commented-out code or dead files.
- Keep plan.md current. It is the memory of this job if the context resets.
- Every decision on an ambiguous point goes into plan.md "Assumptions" and the README's decisions section. The README contains every section the assignment lists, plus state transition tables (outbox item, expense sync state, FX rate state, push delivery, refresh token), and it matches actual behavior and the `pnpm perf` numbers.
