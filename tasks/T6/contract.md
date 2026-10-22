# Contract: Z and X reports

The checks for this task import the modules below by these paths and names. Keep them exactly. Orders are passed in; the clock and the "which counter is this order on" rule are injected; nothing here reads the system time or listens on a port.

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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.
