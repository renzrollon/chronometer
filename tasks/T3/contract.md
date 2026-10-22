# Contract: idempotent order placement

The checks for this task import the modules below by these paths and names. Keep them exactly. Nothing here reads the system clock directly or listens on a port: the store takes its clock as an argument.

`src/idempotency/key.mjs`
- `parseKey(headers)`: `headers` is an object with lower-case names (or `undefined`). No `idempotency-key` header gives `null`. A valid value (a string of 1 to 64 characters from `A-Z a-z 0-9 -`) is returned as is. Anything else (empty, 65 characters, spaces, underscores, non-ASCII, an array, a number) throws `TypeError`. This module is the only place the key syntax is defined.

`src/idempotency/fingerprint.mjs`
- `canonicalJson(value)`: JSON text with object keys sorted at every depth, array order kept, object properties whose value is `undefined` or a function left out, `undefined` at the top level giving `'null'`. Example: `{ b: 1, a: { d: [3, 1], c: null } }` gives `{"a":{"c":null,"d":[3,1]},"b":1}`.
- `fingerprint(body)`: the SHA-256 of `canonicalJson(body)` as 64 lower-case hex characters. Key order does not change it; content and array order do.

`src/idempotency/store.mjs`
- `createIdempotencyStore({ now = Date.now, ttlMs = 86_400_000 } = {})`: `now()` returns milliseconds.
- `store.lookup(key)` returns `null` for an unknown or expired key, otherwise `{ fingerprint, response }`.
- `store.remember(key, fingerprint, response)` stores a deep copy; `lookup` returns a deep copy, so later changes to the original response, or to a looked-up response, never alter what is stored.
- An entry is still there at exactly `ttlMs` after it was stored and gone one millisecond later. `remember` first sweeps every expired entry.

`src/idempotency/guard.mjs`
- `class IdempotencyConflict extends Error` with a `key` property holding the key.
- `guard({ store, key, body, run })` wraps one placement. `run()` performs it and returns a response `{ status, body, headers? }`.
  - `key` is `null` or `undefined`: just return `run()`, every time.
  - A remembered key with the same fingerprint: do not call `run`; return the stored response with its `headers` extended by `'idempotency-replayed': 'true'` (a first response carries no such header, and its `headers` stays `undefined`).
  - A remembered key with a different fingerprint: throw `IdempotencyConflict`, and do not call `run`.
  - Otherwise call `run()`; remember the response (keyed by the fingerprint of `body`) only when its `status` is `201`; return it. A thrown error or a non-201 response is not remembered, so the same key can be retried.

`src/router.mjs` (existing) already shows where this plugs in; wiring it into the router and the order route is a separate task and is not part of this one.
