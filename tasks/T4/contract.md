# Contract: pickup board

The checks for this task import the modules below by these paths and names. Keep them exactly. The clock is always passed in: nothing here reads the system time or listens on a port.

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

`src/router.mjs` (existing)
- The route table above must be reachable through the router the till serves.

Out of scope for this task: subscribing the board to the order book's status changes (the till wires that up).
