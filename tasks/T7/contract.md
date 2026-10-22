# Contract: webhooks

The checks for this task import the modules below by these paths and names. Keep them exactly. Random bytes, the HTTP send and the sleep are all injected, so nothing here uses the network or real timers in a check.

`src/webhooks/registry.mjs`
- `createWebhookRegistry({ randomBytes = crypto.randomBytes } = {})` returns `{ subscribe, list, remove, secretFor }`.
- `subscribe(url)` returns `{ id, url, secret }`. `id` is `wh_` plus a 4-digit counter (`wh_0001`, ...). `secret` is `randomBytes(16)` as 32 lower-case hex characters, different per subscription. `url` must be a string that parses as an absolute `http:` or `https:` URL, otherwise throw `TypeError` (this covers `ftp://...`, relative paths, `''`, `undefined` and numbers) and store nothing.
- `list()` returns `[{ id, url }]` only, never the secret. `remove(id)` returns `true` if it existed, else `false`. `secretFor(id)` returns the secret, or `undefined` once removed or unknown; it is how the deliverer reads it.

`src/webhooks/sign.mjs`
- `sign(secret, body)` returns `'sha256=' + hex(HMAC-SHA256(secret, body))` over the exact string passed.

`src/webhooks/event.mjs`
- `buildEvent({ order, from, to, at }, { randomBytes = crypto.randomBytes } = {})` returns exactly `{ id, event, order, from, to, at }`: `id` is `evt_` plus `randomBytes(8)` as 16 hex characters; `event` is `'order.transition'`; `order` is the id (the argument may be an order object or an id string; nothing else from the order is copied); `from` is the given value or `null`; `to` as given; `at` is an ISO string (a `Date` is converted).

`src/webhooks/deliver.mjs`
- `createDeliverer({ registry, send = (url, init) => fetch(url, init), sleep = (ms) => <promise resolving after ms> })` returns `{ dispatch(event), deliveries() }`.
- `dispatch(event)` never throws (even for an unserialisable event or a registry that throws) and does not wait for delivery: it returns a promise that never rejects and settles once every delivery has been logged. It serialises the event once with `JSON.stringify` and delivers that same string to every subscription in `registry.list()`.
- One attempt calls `send(url, init)` with `init = { method: 'POST', headers: { 'content-type': 'application/json', 'x-kettle-event': event.id, 'x-kettle-signature': sign(secret, body) }, body, signal }`, where `body` is the serialised event, `secret` comes from `registry.secretFor(id)` and `signal` is an `AbortSignal` that is aborted when the attempt times out. `send` may return a promise, may reject, may throw, or may never settle.
- An attempt is successful when the answer's `status` is 200 to 299. The 2-second limit is implemented by calling the injected `sleep(2000)` immediately after `send` and racing the two: if the sleep wins, abort the signal and count the attempt as failed with status `null`; if `send` rejects or throws, the attempt failed with status `null`.
- Up to 4 attempts per subscription. Between attempts call the injected `sleep` with 1000, 2000 and 4000 milliseconds, in that order, and no other waits (do not wait before the first attempt or after the last). Stop at the first success. The same body and the same headers are used on every attempt.
- `deliveries()` returns copies of the log, newest first, capped at 100 entries. Each entry is `{ event, subscription, url, attempts, ok, status }` (`event` is the event id; `status` is the last attempt's status or `null`) and never contains a secret. One entry per subscription per dispatch.

`src/routes/webhooks.mjs`
- `webhookRoutes({ registry, deliverer })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body, type? }`.
- `POST /webhooks` -> `201` with `registry.subscribe(body?.url)` (so the secret is in this response only). A bad or missing url lets `TypeError` propagate for the router to map to `400`.
- `GET /webhooks` -> `200`, `registry.list()`. `GET /webhooks/deliveries` -> `200`, `deliverer.deliveries()`.
- `DELETE /webhooks/:id` -> `200` with `{ id }` when removed, `404` with `{ error: 'not found' }` otherwise.

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.

Out of scope for this task: calling `dispatch` when an order changes status (the till wires that up).
