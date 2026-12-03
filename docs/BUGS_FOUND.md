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
