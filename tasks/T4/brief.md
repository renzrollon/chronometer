# A pickup board for the TV by the window

I run Bramble Roasters. When the pickup window opens on Monday 2 November, I want a TV by the door showing customers what is being made and what is ready to collect, so nobody has to shout names across the shop. It should also help us spot orders that have been sitting ready for too long.

The board has two columns, PREPARING and READY. It is fed by the order status changes the till already goes through (placed, brewing, ready, collected, cancelled). An order is in PREPARING from the moment it is placed until it is ready, in READY until it is collected, and it leaves the board when it is collected or cancelled. Within a column, orders stay in the order they first arrived. The board must tolerate the same status change turning up twice, and a late, stale change must never bring a finished order back. The TV is public, so it shows order numbers only, never customer names.

For each ready order, show how long it has been waiting, in whole minutes (so 9 minutes 59 seconds is 9). From 10 minutes it is late and gets flagged with an exclamation mark.

The TV needs a web page that refreshes itself every few seconds. The same information should also be available as plain JSON for anything else that wants it. Anything that goes into the page must be escaped.

Everything stays in memory, like the rest of the till.

tests required, node:test, no sleeping, no ports
