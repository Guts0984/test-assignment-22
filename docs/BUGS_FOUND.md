# Bugs found by tests

Real defects that a test or smoke run caught. Each fix keeps the check that found it.

| # | Block | Bug | Found by | Fix |
|---|-------|-----|----------|-----|
| 1 | B4 | nginx answered 502 after the api containers were recreated: a failed address stayed marked down | `pnpm smoke` | `max_fails=0` on the re-resolving upstream |
| 2 | B5 | The api could not boot: a `.transform` in the expense schema cannot be expressed in OpenAPI | `apps/api/test/adversarial/exactly-once.adv.test.ts` | sort with `.overwrite`, which keeps the schema representable |
