# Contract: counters, make queue and make tickets

The checks for this task import the modules below by these paths and names. Keep them exactly.

An order, as these modules read it (the order book already produces this shape):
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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.

Out of scope for this task: putting a `counter` onto orders as they are placed (the order book is wired separately).
