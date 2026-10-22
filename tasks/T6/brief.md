# End-of-day and mid-shift reports, split by counter

I run Bramble Roasters. Now that two counters take money, my accountant wants the day's takings split by counter, and I want to be able to look at the same figures in the middle of a shift before the day is over.

The end-of-day report (a "Z" report) covers one calendar day, written as YYYY-MM-DD, and the day an order belongs to is the UTC day on which it was placed, the same day our nightly CSV prints. A bad or impossible date (2026-02-30, "yesterday") is a bad request. Only orders that have been collected count towards takings; cancelled, still-in-progress and ready orders do not. The report gives the number of orders and the net, VAT and total, then the same figures for the bar and for the window, which must always add up exactly to the day's figures. An order that does not name a counter was taken at the bar. A day with no orders reports zeros, not an error. It also shows how many loyalty rewards were redeemed and how many happy-hour discounts were given, and how much they were worth. Those discount lines are recognised by what kind of line they are, never by the words on them.

The mid-shift report (an "X" report) is the same report for today so far, headed X instead of Z, where today is whatever day the till's clock says.

Each report should be available as a plain-text slip for the 34-column printer by the door (nothing wider, headed with the kind and the day) and as JSON for the accountant. Money on the slip is shown in pounds, with a minus sign for the discounts.

Everything stays in memory, like the rest of the till.

tests required, node:test, no sleeping, no ports
