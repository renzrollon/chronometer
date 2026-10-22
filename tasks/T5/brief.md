# Warn me before an origin runs out, and give me a sheet to check deliveries

I run Bramble Roasters. Our roaster has asked for warning before one of our coffees runs out, and for something he can tick off when a delivery arrives. The till already tracks green coffee in grams for each origin (house, Ethiopia and Colombia) and refuses an order it cannot dose.

Each origin should have a "low" level: 1000 g for the house coffee and 500 g for the other two unless I say otherwise when the till starts up. I want one warning each time an origin drops from at-or-above its low level to below it, not one for every cup afterwards, and not for an order that is refused. Stock that is already low when the till starts is not a new warning. Warnings are kept, newest first, with the origin, its level and threshold, and when it happened, and the till should be able to tell something interested (a pager, say) as it happens. If that something breaks, the order that was just taken must still stand.

When a delivery comes in, staff record a restock: a whole, positive number of grams for an origin we actually sell. Anything else is a mistake and must be refused without changing anything. Restocks are kept too, newest first, with the time. Once a delivery brings an origin back above its low level, the next dip below it warns again.

Over HTTP I want to see the levels, the thresholds, which origins are low, and both logs; to record a restock; and to fetch a stock sheet for the printer by the door. The sheet is plain text, fits our 34-column printer, shows the date and time, and has each origin's grams, marked LOW where it is low.

Everything stays in memory, like the rest of the till. The way the till is started today, with no options at all, must keep working.

tests required, node:test, no sleeping, no ports
