# Open the second counter

I run Bramble Roasters. On Monday 2 November, the first Monday of November, we open our second counter, the pickup window by the door. I want one launch, not nine separate jobs. Everything below has to be working together in the till on that morning.

- The window needs its own make queue and make tickets, a pickup board for the TV by the door, and live status pushes to other systems. Every order belongs to a counter, the bar or the window, and an order that does not say is the bar's.
- Both counters must see the same sold-out items, and an order for something that is sold out is refused with a message naming each item.
- Double-taps from two iPads must stop creating duplicate orders.
- The regulars were promised digital stamp cards for the opening: ten stamps earn a free drink.
- The roaster wants warning before an origin runs out, and a sheet to check deliveries against.
- The accountant wants end-of-day and mid-shift reports split by counter, now that two counters take money.
- And to fill the window's quiet afternoons, a weekday happy hour: batch filter is half price from 14:00 to 16:00 Bristol time, and it must not stack with a loyalty reward.

Orders keep working exactly as they do today for anyone who does not use the new things, and the old nightly CSV for the accountant's legacy system must not change at all. Everything stays in memory, like the rest of the till, and the web server stays a thin layer over a till that I can drive end to end in tests with a fake clock, a fake sender and no waiting. Update the README and the CHANGELOG for the new features and endpoints.

tests required, node:test, no sleeping, no ports
