# Stop double-taps from making duplicate orders

I run Bramble Roasters. With two counters there are now two iPads taking orders, and a nervous double-tap on either one has been sending the same order twice. The customer gets two make tickets and is charged for two coffees. I want that to stop.

When an iPad sends an order it can attach a key it made up for that tap: one to 64 letters, digits or dashes. If the till sees the same key again with the same order, it must not place a second order; it hands back exactly what it answered the first time, and tells the iPad that this answer is a replay so the iPad can tell a repeat from a new order. The "same order" check must not care about the order in which the fields happen to be written in the request.

If the same key turns up with a different order, that is a mistake on the iPad's side and has to be refused as a conflict, without placing anything. A key that is not in the allowed form is a bad request. No key at all means the till behaves exactly as it does today.

Only an order that was actually placed gets remembered. If an attempt is refused (out of stock, say), the iPad must be able to try again with the same key. A replay must show the order as it was when first placed, even if the order has since moved on to brewing. Keys are forgotten after 24 hours.

Everything stays in memory, like the rest of the till.

tests required, node:test, no sleeping, no ports
