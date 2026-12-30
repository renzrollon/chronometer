# Put the hub somewhere the officers can try it

The officers want a week with the hub before we let members near it. It has to be on the internet, not on my laptop, and it has to be the real thing, built the way we'd build it for members.

The trouble is that they can't get in. The tools we use to sign in as somebody, change the date and read the outbox switch themselves off in a real build. I want a way to turn them on for the test site, and only there.

Put a passphrase in front of the whole site. I'll give it to the officers. Nobody else should see anything.

The one thing that must never happen is somebody pressing Reset on a database with real members in it. The test site will only ever hold made-up people. I want the software to know the difference, not me.

Our normal site has to carry on exactly as it is. My notes so far are in the setup guide.

tests required, vitest, no sleeping, no ports, no new dependencies
