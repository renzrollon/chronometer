# Contract: stamp cards, happy hour, pricing and receipt changes

The checks for this task import the modules below by these paths and names, and also re-run the existing pricing and receipt checks, which must keep passing for current callers. Keep the names exactly. Nothing reads the system clock or listens on a port: the time of an order is passed in.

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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.

Out of scope for this task: crediting, spending or refunding stamps as orders move (the order book is wired separately), and the card and counter fields on the order itself.
