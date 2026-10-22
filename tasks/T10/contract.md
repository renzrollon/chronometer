# Contract: opening the second counter

This is the whole change. The checks import the modules below by these paths and names; keep them exactly. Clocks, random bytes, the HTTP sender and the sleep are always injected, so nothing here reads the system time, waits, uses the network or listens on a port in a check. The existing behaviour of every current module must keep working for current callers, and `src/legacy/csv_export.mjs` and `test/legacy-csv.test.mjs` must not change at all (the legacy exporter's checks are re-run).

Every feature below ships its own route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body, type? }`. The router mounts them (see the wiring section), and the order book, board, webhooks and reports are plugged into one till.

## Sold-out list

`src/sold-out/list.mjs`
- `createSoldOutList()` returns a fresh, independent list with `mark(sku)`, `restore(sku)`, `has(sku)` and `all()`.
- `mark(sku)` throws `UnknownSku` (from `src/menu.mjs`) for a sku that is not on the menu, and leaves the list unchanged. Marking twice is harmless.
- `all()` returns the sold-out skus as an array sorted alphabetically.

`src/sold-out/check.mjs`
- `class ItemUnavailable extends Error`, with `skus` (array of the sold-out skus) and a message that mentions each of them.
- `assertAvailable(lines, list)`: `lines` are order lines (`{ sku, qty? }`). Returns normally when no line is sold out (an empty `lines` is fine). Otherwise throws `ItemUnavailable` whose `skus` holds every sold-out sku once, in order of first appearance in `lines`.

`src/sold-out/menu-today.mjs`
- `menuToday(list)` returns an object with exactly the keys of `MENU` (same order), each value the menu entry plus `available: boolean` (false when the list has the sku). The menu entry's own fields (for example `pence`) are kept.

`src/routes/sold-out.mjs`
- `soldOutRoutes({ soldOut })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` receives the regex capture groups as `params` and returns `{ status, body, type? }`.
- `GET /sold-out` -> `200`, body is `soldOut.all()`.
- `PUT /sold-out/:sku` -> marks the sku, then `200` with the new `soldOut.all()`. An unknown sku is not caught: `UnknownSku` propagates out of the handler for the router to map to `400`.
- `DELETE /sold-out/:sku` -> restores the sku, then `200` with the new `soldOut.all()`.
- `GET /menu/today` -> `200`, body is `menuToday(soldOut)`.

## Counters, make queue and make tickets

An order, as these modules read it (this is the shape the order book stores):
`{ id, customer, status, counter?, price: { lines: [{ sku, name, kind, qty, net, vat }, ...] }, history: [{ status, at }, ...] }`. `history[0].at` is the placement time as an ISO string. A line's `kind` is one of `drink`, `food`, `beans`, `reward`, `discount`. A stored order may have no `counter`.

`src/counters.mjs`
- `COUNTERS` is `['bar', 'window']`.
- `parseCounter(value)`: `undefined` gives `'bar'`; `'bar'` and `'window'` come back as given; anything else (including `null`, `''`, `0` and `'BAR'`) throws `TypeError`.
- `counterOf(order)`: the order's counter, or `'bar'` when it has none.

`src/tickets/ticket.mjs`
- `makeItems(order)`: the drink and food lines only, in line order, each reduced to `{ qty, name }`.
- `renderTicket(order)`: plain text, lines joined with `\n` and a trailing `\n`, no line longer than 34 characters. First line `MAKE · BAR` or `MAKE · WINDOW` (the counter, upper case, with the middle dot). Second line holds the order id and the customer. Then a rule of 34 dashes. Then one line per item, `<qty> × <name>` (a multiplication sign). Over-long lines are clipped to 34 characters, ending with `…`.

`src/tickets/queue.mjs`
- `makeQueue(orders, counter)`: the orders whose `status` is `placed` or `brewing` and whose `counterOf` equals `counter`, sorted by `history[0].at` ascending with ties broken by `id`. Each entry is `{ id, customer, status, placed, items }`, where `placed` is `history[0].at` and `items` is `makeItems(order)`. It does not reorder or modify the array it was given.

`src/routes/tickets.mjs`
- `ticketRoutes({ book })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` receives the regex capture groups as `params` and returns `{ status, body, type? }`. `book` offers `list()` (all orders) and `get(id)` (an order or `null`).
- `GET /counters/:counter/queue` -> `200`, body is `makeQueue(book.list(), parseCounter(counter))`. An unknown counter lets `TypeError` propagate for the router to map to `400`.
- `GET /orders/:id/ticket` -> `200` with body `renderTicket(order)` and `type: 'text/plain'`; `404` with `{ error: 'not found' }` for an unknown id.

## Idempotent order placement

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

## Pickup board

`src/board/state.mjs`
- `createBoard()` returns `{ apply(event), snapshot() }`.
- `apply({ order, to, at })`: `order` is an order id string or an object with an `id`; `to` is a status name; `at` is an ISO string or a `Date`. Only the id is ever stored.
  - `placed`, `brewing`: the id joins `preparing` unless it is already in `preparing` or `ready`.
  - `ready`: the id leaves `preparing` and joins `ready` with `since` set to `at` as an ISO string; a repeat keeps the first `since`.
  - `collected`, `cancelled`: the id leaves both columns and is remembered as finished; any later event for a finished id is ignored.
  - Columns keep first-arrival order and list an id at most once.
- `snapshot()` returns a fresh copy: `{ preparing: [id, ...], ready: [{ id, since }, ...] }`.

`src/board/wait.mjs`
- `LATE_MINUTES` is `10`.
- `waitMinutes(since, now)`: whole minutes from `since` to `now` rounded down; both may be a `Date`, an ISO string or milliseconds.
- `isLate(minutes)`: `true` when `minutes >= LATE_MINUTES`.

`src/board/render.mjs`
- `renderBoard(snapshot, now)` returns an HTML page (string). It has a `PREPARING` heading and a `READY` heading, a `<meta http-equiv="refresh" content="10">`, an `<li>` per id under PREPARING (`<li>K-0003</li>`) and an `<li>` per ready order written `<li>K-0001 9m</li>`, with ` !` after the minutes when late (`<li>K-0002 22m !</li>`). Ids are HTML-escaped (`& < > " '`).

`src/routes/board.mjs`
- `boardRoutes({ board, now = () => new Date() })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body, type? }`.
- `GET /board` -> `200`, `type: 'text/html'`, body `renderBoard(board.snapshot(), now())`.
- `GET /board.json` -> `200`, body `{ preparing, ready }` where each ready entry is `{ id, since, minutes, late }`, with `minutes` and `late` worked out at `now()`.

## Low-stock alerts, restocks and the stock sheet

`src/inventory.mjs`
- Keeps its existing exports (`OPENING_STOCK`, `OutOfStock`, `createInventory`) and adds `DEFAULT_THRESHOLDS`, equal to `{ house: 1000, ethiopia: 500, colombia: 500 }`.
- `createInventory(stock = OPENING_STOCK, { thresholds, now = () => new Date(), onLow } = {})`. `thresholds` is merged over `DEFAULT_THRESHOLDS`. `now()` returns a `Date`. `onLow(alert)` is optional.
- `reserve(lines)` records, after a successful reservation only, one alert for each origin that went from at-or-above its threshold to below it: `{ origin, level, threshold, at }` with `level` the grams left after the reservation and `at` an ISO string from `now()`. Alerts are kept newest first. `onLow` is called once per alert with a copy; if it throws, the reservation still stands and the alert is still recorded. A refused reservation records and calls nothing.
- `restock(origin, grams)`: `origin` must be one a menu item draws from, otherwise `TypeError`; `grams` must be a whole number of at least 1, otherwise `RangeError` (so `2.5`, `0`, `-5` and the string `'10'` are refused). Nothing changes on a refusal. On success it adds the grams, logs `{ origin, grams, at }` (newest first) and returns a copy of that entry.
- `thresholds()` returns a copy of the effective thresholds. `low()` returns the origins whose level is currently below their threshold (those with a threshold). `alerts()` and `restocks()` return copies of the logs, newest first.

`src/stock/crossings.mjs`
- `crossings(before, after, thresholds)` is pure. `before` and `after` map origin to grams. It returns, in the key order of `before`, the origins with a threshold and present in `after` whose grams went from `>= threshold` to `< threshold`. An origin with no threshold, or missing from `after`, never appears.

`src/stock/sheet.mjs`
- `renderStockSheet(snapshot, thresholds, at)` returns plain text with a trailing `\n`, no line longer than 34 characters: `STOCK SHEET`, then the UTC date and time of `at` as `YYYY-MM-DD HH:MM`, then a rule of 34 dashes, then one row per origin of `snapshot` (in its key order) with the origin on the left and `<grams>g` right-aligned to column 34, followed by ` LOW` after the grams when the origin has a threshold and its grams are below it. An origin name too long for the row is clipped and ends with `…`.

`src/routes/inventory.mjs`
- `inventoryRoutes({ inventory, now = () => new Date() })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body, type? }`.
- `GET /inventory` -> `200`, body `{ levels, thresholds, low, alerts, restocks }` (from `snapshot()`, `thresholds()`, `low()`, `alerts()`, `restocks()`).
- `GET /inventory/sheet` -> `200`, `type: 'text/plain'`, body the stock sheet at `now()`.
- `POST /inventory/restock` -> `201` with the entry `inventory.restock(body.origin, body.grams)` returns. A missing body is passed on as undefined fields, so it throws; `TypeError` and `RangeError` propagate for the router to map to `400`.

## Z and X reports

An order, as these modules read it: `{ id, status, counter?, price: { lines: [{ sku, name, kind, qty, net, vat }, ...], net, vat, total }, history: [{ status, at }, ...] }`. `history[0].at` is the placement time as an ISO string. A line's `kind` is `drink`, `food`, `beans`, `reward` or `discount`; reward and discount lines carry negative `net` and `vat`.

`src/reports/day.mjs`
- `parseDay(text)` returns the text when it is a real `YYYY-MM-DD` day; otherwise throws `TypeError` (wrong shape such as `2026-11-2`, an impossible date such as `2026-02-30` or `2026-13-01`, a non-string, or a full timestamp).
- `utcDay(date)`: the `YYYY-MM-DD` UTC day of a `Date` or ISO string.
- `ordersOn(orders, day)`: the orders whose `history[0].at` falls on that UTC day, in the original order.

`src/reports/z-report.mjs`
- `computeReport(orders, day, { kind = 'Z', counterOf } = {})`. `counterOf(order)` is required (throws `TypeError` if it is not a function) and returns `'bar'` or `'window'`; any other value throws `TypeError`. This module never reads `order.counter` itself.
- Only orders placed on `day` with `status === 'collected'` count. The result is numbers only:
  `{ kind, day, orders, net, vat, total, rewards: { count, net }, happyHour: { count, net }, counters: { bar: { orders, net, vat, total }, window: { orders, net, vat, total } } }`.
  The top-level figures sum each counted order's `price.net`, `price.vat` and `price.total`. `rewards` sums `qty` and `net` over lines whose `kind` is `reward`; `happyHour` does the same for `kind` `discount`. Both are found by kind, never by name. With nothing counted, every figure is `0`.

`src/reports/z-print.mjs`
- `printReport(report)` returns plain text with a trailing `\n`, no line longer than 34 characters, using `formatPence` from `src/pricing.mjs` (existing, unchanged). Lines in order: `<kind> REPORT`; the day; a rule of 34 dashes; rows `Orders`, `Net`, `VAT`, `TOTAL`; a rule; rows `Bar (<orders>)` and `Window (<orders>)` with each counter's total; a rule; rows `Rewards x<count>` and `Happy hour x<count>` with their nets (for example `-£2.50`). A row is the label on the left and the money right-aligned to column 34; a label too long for its row is clipped and ends with `…`.

`src/routes/reports.mjs`
- `reportRoutes({ book, now = () => new Date(), counterOf })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body, type? }`. `book.list()` returns all orders.
- `GET /reports/z/:date` -> `200`, `type: 'text/plain'`, body `printReport` of the Z report for `parseDay(date)`.
- `GET /reports/z/:date.json` -> `200`, body the Z report object (no `type`).
- `GET /reports/x` and `GET /reports/x.json` -> the same two forms for an X report (`kind: 'X'`) of `utcDay(now())`.
- A malformed date lets `TypeError` propagate for the router to map to `400`.

## Webhooks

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

## Stamp cards, happy hour, pricing and receipt changes

A priced line: `{ sku, name, kind, qty, net, vat }`, with `sku: null` for the two discount lines below. Existing `priceLines(lines)` returns `{ lines, net, vat, total }`.

`src/loyalty/stamps.mjs`
- `REWARD_STAMPS` is `10`.
- `parseCard(value)` returns the value when it is a string matching `BR-` plus exactly four digits (case and whitespace as given), otherwise throws `TypeError`.
- `createStampBook()` returns `{ balance, rewardDue, credit, spend, giveBack }`. Each method throws `TypeError` for a malformed card. `balance(card)`: stamps held, `0` for a card never stamped. `rewardDue(card)`: `balance >= 10`. `credit(card, n)`: `n` must be a whole number `>= 0` (otherwise `RangeError`), adds it and returns the new balance. `spend(card)`: takes 10 and returns the new balance; if the card holds fewer than 10 it throws `RangeError` and changes nothing. `giveBack(card)`: adds 10 and returns the new balance. Cards are independent.
- `stampsEarned(price)`: for a priced order `{ lines }`, the sum of `qty` over lines with `kind === 'drink'`, minus 1 when the order has a line with `kind === 'reward'`, never below 0.

`src/loyalty/reward.mjs`
- `rewardNet(pricedLines)`: the unit price (`net / qty`) of the cheapest line with `kind === 'drink'`, the first such line winning a tie; `0` when there is no drink line or the list is empty. Returns a positive number (the amount to take off). Imports nothing from `src/`.

`src/loyalty/stamp-row.mjs`
- `stampRow(balance)` returns `{ left: 'Stamps', right }` where `right` is ten stars, `min(10, balance)` of them `★` and the rest `☆`, then a space, then `<balance>/10` (for example `★★★☆☆☆☆☆☆☆ 3/10`, and `★★★★★★★★★★ 12/10` past a full card).

`src/happy-hour/window.mjs`
- `isHappyHour(at)`: `at` is a `Date`. True from 14:00 up to but not including 16:00 in the `Europe/London` time zone (via `Intl`, so British Summer Time and GMT each apply), Monday to Friday only.

`src/happy-hour/discount.mjs`
- `FILTER_OFF` is `145`.
- `happyHourDiscount(pricedLines)` returns `{ qty, net }`: `qty` is the total `qty` of lines whose `sku` is `'filter'`, `net` is `-145 * qty`, and exactly `0` (not `-0`) when `qty` is 0. Imports nothing from `src/`.

`src/pricing.mjs` (existing; keeps `VAT_RATE`, `formatPence`)
- `priceLines(lines, { reward = false, at } = {})`. With no options the result is exactly what it is today.
  - Truthy `reward`: if `rewardNet(menu lines) > 0`, append one line `{ sku: null, name: 'Loyalty reward', kind: 'reward', qty: 1, net: -<that amount>, vat }`. A falsy `reward` (`false`, `undefined`, `null`, `0`) is ignored. A reward with no drink adds nothing.
  - Otherwise, if `at` is given and `isHappyHour(at)` and `happyHourDiscount(menu lines).qty > 0`: append one line `{ sku: null, name: 'Happy hour', kind: 'discount', qty, net, vat }` with `qty` and `net` from `happyHourDiscount`.
  - Reward and happy hour never stack: when a reward line was added there is no happy-hour line, and the filters stay at menu price.
  - The `vat` of either appended line is the half-up rounding of `0.2 * |net|`, negated. Totals include the appended line.

`src/receipt.mjs` (existing; keeps `renderReceipt(order)`)
- Reward and happy-hour lines print like any other line (`1 × Loyalty reward  -£2.50`, `3 × Happy hour  -£4.35`).
- When `order.card` is set, a stamp row is added after the TOTAL row: `stampRow(order.stamps ?? 0)` laid out as its `left` and `right` in the same 34-column row format as the other rows (no line wider than 34). An order without `card` prints no stamp row.

`src/routes/cards.mjs`
- `cardRoutes({ stamps })` returns a route table: an array of `[verb, pattern, handler]` tuples, where `pattern` is a `RegExp` tested against the path and `handler(params, body, headers)` returns `{ status, body }`. It holds exactly one route: `GET /cards/:card`, whose pattern matches `/cards/<one path segment>` and nothing deeper, and whose handler returns `200` with `{ card, stamps, rewardDue }` for a well-formed card (`stamps` `0` and `rewardDue` `false` for an unused one). A malformed code lets `TypeError` propagate for the router to map to `400`.

## Wiring: orders, router, till and server

`src/orders.mjs`
- Keeps `FLOW` and `BadTransition`. `createOrderBook({ store = createStore(), inventory = createInventory(), now = () => new Date(), stamps, soldOut, onTransition } = {})` returns `{ inventory, place, get, advance, list }`; `stamps`, `soldOut` and `onTransition` are optional.
- `place({ customer, lines, card, counter })`, checks in this order, each failing before anything is reserved, spent or emitted:
  1. `customer` a non-empty string and `lines` a non-empty array, otherwise `TypeError`;
  2. when `card` is given (not `undefined` or `null`), `parseCard(card)` (`TypeError`), even when no stamp book is wired;
  3. `counter` through `parseCounter` (`undefined` is `'bar'`; anything unknown is `TypeError`);
  4. when a sold-out list is wired, `assertAvailable(lines, soldOut)` (`ItemUnavailable`), before pricing, stock or stamps;
  5. read `now()` exactly once for the whole placement; use it as `at` for pricing and as the first history entry;
  6. a reward is requested when `card` is given, a stamp book is wired and `stamps.rewardDue(card)`; price with `priceLines(lines, { at, reward })`;
  7. `inventory.reserve(lines)` (a refusal leaves the stamps untouched);
  8. only then, when `card` and `stamps` are both present: if the price holds a line of `kind === 'reward'`, `stamps.spend(card)` and the order's `stamps` is the returned balance; otherwise `stamps.balance(card)`.
  The stored order is `{ id, customer, card?, counter, lines, price, status: 'placed', history: [{ status: 'placed', at: <ISO> }], stamps? }`: `card` is present only when one was given; `counter` is always present; `stamps` exists only when a card and a stamp book are both present. The call then emits once and returns the order.
- `advance(id, to)`: unknown id gives `null` and emits nothing; a move `FLOW` does not allow throws `BadTransition` and emits nothing. A successful move records `{ status: to, at: <ISO from one now() read> }` in history and never reprices the order. Cancelling releases the stock and, when the order spent a reward (a `reward` line on its price) and has a card and a stamp book wired, gives the ten stamps back with `stamps.giveBack(card)` and records the new balance in `order.stamps`. Collecting an order with a card, with a stamp book wired, credits `stampsEarned(order.price)` and records the new balance in `order.stamps`. The order is stored before the event is emitted.
- Events: `onTransition({ order: <order id>, from, to, at })` where `from` is `null` for a placement, `to` and `from` are statuses and `at` is the ISO string recorded in history. It is called once per successful placement and once per successful advance, after the order is stored, and never for a refused placement or move.

`src/router.mjs`
- `createRouter(book, { tables = [], idempotency } = {})` returns `route(method, path, body, headers = {})`, which returns `{ status, body, type?, headers? }`.
- Core routes first, as today (`GET /menu`, `POST /orders`, `GET /orders/:id`, `POST /orders/:id/advance`, `GET /orders/:id/receipt`), then every route table in `tables` (an array of tables; each table is an array of `[verb, pattern, handler]` tuples, `pattern` a `RegExp`). A handler is called `handler(params, body, headers)` and its result is returned untouched, including a `headers` property and a `type`.
- `POST /orders`: without an `idempotency` store the `idempotency-key` header is ignored. With one, it is `guard({ store: idempotency, key: parseKey(headers), body: body ?? {}, run })`, where `run` places the order and answers `201`. A first answer carries no `headers`; a replay of the same key and equivalent body returns the first answer with `headers: { 'idempotency-replayed': 'true' }` and places nothing more; the same key with a different body is `409` and places nothing; a malformed key is `400`; a refused attempt (any non-`201`) is not remembered, so the same key can be retried.
- Error mapping (response `{ status, body: { error: <message> } }`), applied to core routes and table handlers alike: `UnknownSku`, `TypeError`, `RangeError` -> `400`; `BadTransition`, `IdempotencyConflict` -> `409`; `OutOfStock`, `ItemUnavailable` -> `422`; anything else is rethrown. An unmatched route is `404` with `{ error: 'not found' }`.

`src/till.mjs`
- `createTill({ now = () => new Date(), stock, send, sleep } = {})` is the composition root and returns `{ route, book, inventory, stamps, soldOut, board, webhooks: { registry, deliverer } }`, where `route` is the router.
- One store and one clock `now`. `inventory = createInventory(stock, { now })` (an undefined `stock` means the opening stock). One stamp book and one sold-out list, each shared by the order book and the routes that read them. A board, a webhook registry and a deliverer created with `send` and `sleep` (so a check can replace both). An idempotency store whose clock is `() => now().getTime()`.
- One `onTransition` feeds both: `board.apply(transition)` and `deliverer.dispatch(buildEvent(transition))`.
- The route tables mounted, with the same shared objects: cards (`stamps`), inventory (`inventory`, `now`), board (`board`, `now`), reports (`book`, `now`, `counterOf` from `src/counters.mjs`), tickets (`book`), sold-out (`soldOut`) and webhooks (`registry`, `deliverer`).
- Checked end to end through `route`: a window order with a card placed at 14:30 on a Monday gets a happy-hour line, shows on the board and in the window's queue, moves through brewing, ready and collected, leaves the board, credits the card one stamp, appears in the Z report under `counters.window`, and produces four signed webhook events (placed, brewing, ready, collected) that all log as delivered on the first attempt; a double tap with an `idempotency-key` places one order; a sold-out item is `422` with nothing reserved, and the order is accepted again once the item is restored.

`src/server.mjs`
- `serve(port)` builds the till with `createTill()` and adapts `node:http` onto `route`, passing the request's headers as the fourth argument and writing the result's `headers` (if any) onto the response along with the content type. It is not exercised by a check (it listens on a port).
