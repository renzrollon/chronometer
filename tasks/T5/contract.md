# Contract: low-stock alerts, restocks and the stock sheet

The checks for this task import the modules below by these paths and names. Keep them exactly. Clocks are injected; nothing here sleeps or listens on a port. The existing behaviour of `createInventory` (reserve, release, level, snapshot, all-or-nothing reservation, `OutOfStock`) must keep working, including `createInventory()` with no arguments and `createInventory(stock)` with only a stock.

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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.
