# Contract: sold-out list

The checks for this task import the modules below by these paths and names. Keep them exactly.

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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves. The router also has to map `ItemUnavailable` to status `422`, like `OutOfStock`.
