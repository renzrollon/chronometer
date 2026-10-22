# A second counter with its own make queue and tickets

I run Bramble Roasters. On Monday 2 November we open a second counter, the pickup window by the door. Until now there has only been the bar, so an order never said where it was placed. From now on every order belongs to one of two counters, the bar or the window. If an order does not say, it is the bar's, and so is every order that was placed before the window opened. Any other counter name is a mistake and should come back as a bad request.

Each counter needs to see only its own work. The window's make queue should list the orders the window still has to make (placed or being brewed, not ones that are ready, collected or cancelled), oldest first, and when two orders were placed at the same moment the lower order number goes first. Each entry should say who it is for, where the order is, when it was placed, and what to make.

The people on the machine also need a make ticket for each order, a small plain-text slip that fits the same 34-column printer as our receipts. It names the counter, the order number and the customer, then lists what to make. What to make is the drinks and the food only: no bags of beans, no prices, and none of the money lines for rewards or discounts. Long names must not run past the edge of the slip.

Everything stays in memory, like the rest of the till.

tests required, node:test, no sleeping, no ports
