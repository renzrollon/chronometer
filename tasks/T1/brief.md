# One sold-out list for both counters

I run Bramble Roasters. On Monday 2 November we open a second counter, the pickup window by the door, and from that day both counters sell from the same menu. When something runs out (the miso brownies go first), the bar and the window must tell customers the same thing, so there has to be one sold-out list for the whole till, not one per counter.

Staff should be able to mark an item sold out and put it back when it is restocked, and anyone should be able to see the current list over the till's HTTP interface. Marking something that is not on our menu is a mistake and should come back as a bad request. The list stays exactly as staff left it until they restore an item: it does not clear itself at closing time.

The iPads at both counters also need a "today's menu": the whole menu, with each item showing whether it can be sold right now.

If an order asks for something that is sold out, it has to be refused, and the refusal has to name every sold-out item on the order, each once, in the order they appear on it. Orders made only of items that are in stock are untouched.

Everything stays in memory, like the rest of the till.

tests required, node:test, no sleeping, no ports
