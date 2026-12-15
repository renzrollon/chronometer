# Contract: hosted test site

## `hub/src/proxy.ts`

- `proxy(request: NextRequest): Response`
- `config` with `matcher`

## `hub/src/auth/uatAccess.ts`

- `UAT_ACCESS_COOKIE`
- `accessCookieValue(passphrase: string, secret: string): string`
- `accessCookieHeader(value: string): string`
- `clearedAccessCookieHeader(): string`
- `hasValidAccessCookie(header: string | null, passphrase: string, secret: string): boolean`
- `passphraseMatches(given: string, passphrase: string): boolean`
- `safeNext(raw: string | null | undefined): string`

## `hub/src/app/api/uat-access/route.ts`

- `POST` for `POST /api/uat-access`

## `hub/src/app/uat-access/page.tsx`

- default export `Page({ searchParams })`

## `hub/src/http/uat.ts`

- `uatPassphrase(): string`

## `hub/src/http/dev.ts`

- `isUatMode(): boolean`
- `devToolsEnabled(): boolean`

## `hub/src/db/repos/uatSetting.ts`

- `SYNTHETIC_KEY`
- `readSetting(db, key)`
- `writeSetting(db, key, value)`
- `deleteSetting(db, key)`
- `hasSyntheticMarker(db)`
- `readRuntimeToday(db)`
- `writeRuntimeToday(db, date)`

## `hub/src/db/client.ts`

- `POOL_OPTIONS`

## `hub/src/http/validate.ts`

- `uatEmailSchema`

## `hub/src/ui/join.ts`

- `EMAIL_HELPER`
- `UAT_EMAIL_HELPER`
- `emailHelper(uatMode: boolean): string`

## `hub/src/ui/signIn.ts`

- `OUTBOX_LINK_LABEL`
- `UAT_NO_EMAIL_SENTENCE`

## `hub/src/ui/components/Banner.tsx`

- `UAT_BANNER_TEXT`

## `hub/db/migrations/0005_uat_setting.sql`

- `0005_uat_setting.sql` as the fifth entry of `applied`

## Tables, columns and variables the tests read

- table `uat_setting` with `key` and `value`
- column `locked_at` of table `auth_token`
- table `code_attempt` with `client_address`, index `code_attempt_client_idx`
- `HUB_UAT_MODE`, `HUB_UAT_PASSPHRASE`, `HUB_MIGRATIONS_DIR`, `HUB_TODAY`

## Files a test reads as text

- `hub/src/proxy.ts`
- `hub/src/auth/cookie.ts`
- `hub/src/app/join/JoinClient.tsx`
- `hub/src/app/join/page.tsx`
- `hub/src/app/sign-in/SignInClient.tsx`
