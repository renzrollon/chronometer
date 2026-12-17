# Design

## Context

See `proposal.md` for the reasons. What shapes the approach:

- The catalog rules demand exact contracts. `targets/kettle/rules.mjs` `validateTask` refuses any id outside T1 to T10, any source commit but `4a65c70` and any contract without an oracle path. `lib/catalog.mjs` `validateTaskDir` already accepts a kettle task with a bare starting commit (`base`).
- The precheck compares a contract with what the hidden tests import (`lib/hidden-imports.mjs` `checkContract`). A test that imports only what the snapshot holds and exports asks for nothing.
- Hidden tests and answers come from one commit of the target, checked by hash (`lib/materialize.mjs`). This repository tracks none of them.
- The sandbox can neither write in a target checkout nor sign a commit. Commits here and in the targets are signed.
- The ledger keeps `hidden: { passed, total, pass, status, reason }` (`bin/run.mjs` `gradeFields`), and the report derives the fraction from it (`bin/report.mjs` `toRun`).
- No ledger row records which text of a task it ran.

The behaviours, the planted bugs, the trial results and a working test helper are in `.claude/handoff/open-tasks-answer-key.md`. That file is ignored by git and stays so (D9). Whoever writes the tasks reads it first, from the main checkout when they work in a worktree. It also lists, for each task, the wrong answers that the tests must catch and the sensible ones they must accept.

## Goals / Non-Goals

**Goals:**

- A brief that a shopkeeper or a society's volunteer could have typed.
- Tests that pass on any sensible answer and fail on a wrong or unwired one.
- One command for the owner, rehearsed before it is handed over.

**Non-Goals:**

- Measuring code quality. That is `measure-code-quality`.
- Reading an arm's final message to see which bugs it reported. Only a fixed bug counts.
- Recording the task text in the ledger. New ids make it unnecessary here.

## Decisions

### 1. New ids, not edits in place (D1)

T9's snapshot is built from the oracle files of T1 to T8, and T10's oracle must be their union, so T5 and T8 cannot change answers without moving two other tasks. 27 published rows carry T5, T8 and griddle-6, and a regrade always loads the current task, so an edit in place would grade old runs with new tests. The new tasks are T11, T12, T13 and `griddle-7`. The old three stay in the catalog and are in no new phase, so no subject is run twice.

### 2. What an open task's `task.json` holds (D2)

```json
{
  "task": "T11",
  "target": "kettle",
  "style": "open",
  "snapshot": "baseline",
  "commit": "<40 hex digits>",
  "alternate": "T10",
  "behaviours": { "B1": "stated", "B7": "implied" },
  "entry": [],
  "hidden": ["test/open-low-stock.test.mjs"],
  "oracle": ["..."],
  "sha256": { "...": "..." }
}
```

`entry` and `alternate` may be absent. The validator refuses `behaviours`, `entry` and `alternate` on a detailed task.

- **Brief.** At most 250 words, counted on the text without the heading marks. No backtick, and no token that looks like a path with a code extension.
- **Interface note.** `contract.md`, checked by griddle's name-only rule, which moves to `lib/catalog.mjs` so that both targets use one function. Then: one to eight list items, no path that matches the target's source paths, and no code span of the form `name(...)`.
- **Kettle.** `validateTask` returns early for an open task, after checking that it starts from `baseline` or from a `base`. `validateTasks` looks at T1 to T10 only.

### 3. Tests enter where the app starts (D3)

**Kettle.** Every answer has to leave `serve()` in `src/server.mjs` working, because that is how the shop starts the till. A hidden test runs it in a worker, with `http.createServer` replaced before the app is loaded and `Date` mocked, and sends requests to the handler the app registered. Measured on 2026-12-16 on the baseline and on the finished app: no port, a frozen clock, about 30 ms a till, and no state shared between tests even when the app keeps it on `globalThis`.

Assembling the app by hand, as T5's tests do, was rejected. A correct answer that adds its own composition root would fail, and a feature that nobody wired in would pass. The second happened in `three-way`.

**Griddle.** Route files, pages and `hub/src/proxy.ts` are found by the framework, so their paths are facts and not choices. `entry` lists them. The proxy test also accepts `hub/src/middleware.ts`, the framework's older name for the same file, so `entry` lists both. A test takes the access cookie from the answer to the passphrase form and sends it back; it never names the cookie. It makes a database of real-looking people with the existing `migrate` and one insert; it never names the marker.

The precheck's import check runs for an open task with an empty contract. A file under `entry` is exempt by path and by every name imported from it: the snapshot lacks it, so its exports cannot be read there. `readImports` already reads dynamic imports with a literal path; a dynamic import of a relative path that is not a literal is refused, because it cannot be checked.

A hidden test loads an `entry` file with a literal dynamic `import()` inside each test, never with a static import. A static import of a file the snapshot lacks stops the whole test file from loading, so the run on the snapshot would report no test title and every behaviour would read as untested. The precheck refuses a static import of an `entry` file and names it.

### 4. Behaviours (D4)

A new pure module, `lib/behaviours.mjs`, holds the one definition of the tag and the count:

- `behaviourOf(name)`: the id in a test name of the form `B<number>: `, at the start or after a space. Vitest joins describe titles in front of a title, so the tag is not always first. A name that holds two or more tags has none, so a tag in a describe title makes its tests untagged and the precheck refuses them.
- `tallyBehaviours({ declared, tests, exempt })` returns `{ met, total, kinds: { <kind>: { met, total } }, unmet: ['B2'], untested: [], undeclared: [], untagged: 0 }`. An id that no test carries is in `unmet` and in `untested`. An id that a test carries and `declared` lacks is in `undeclared`.
- `exempt` is the hidden paths that the snapshot also holds: baseline test files that a right answer must change, put in the hidden list in a version that passes on the answers (griddle-7 has some, such as a count of migrations). Their tests carry no id. They count for the criterion's status, its test counts and its all-or-nothing verdict, as today, and the tally, `untagged` and the check that nothing is met at the start ignore them. A test is matched to its file by the `<file> > ` prefix that vitest gives every name; node:test names carry no file, so the precheck refuses an exempt file on a target whose runner is not vitest. No kettle open task replaces a baseline file.

The grader puts the result on the hidden criterion as `behaviours`, without `untested`, `undeclared` and `untagged`. `gradeFields` copies it to `hidden.behaviours` in the row. Both are absent for a task that declares none, so old rows and old grades do not change. The precheck uses the three left out. `bin/grade.mjs` prints the behaviours met and the unmet ids of a task that declares them, beside the criterion statuses it prints today.

Counting tests was rejected: the weight of a requirement would depend on how many tests someone wrote for it.

### 5. Two checks on the tests themselves (D5)

- **Too loose.** The precheck runs the hidden tests on the starting snapshot and refuses a behaviour that is already met.
- **Too strict.** The oracle check also overlays the oracle files of the `alternate` task and runs the hidden tests there, alone. For T11 and T12 that is T10's answer, the finished app, which has another composition root and other modules. For `griddle-7` it is griddle-6's answer. The alternate's own baseline tests are not run: it solves more than was asked, so some of them may differ.

A behaviour that says something stays off is already true of the starting code, which does not have the feature at all. Its test therefore first shows the feature on, then shows it off in the case the behaviour names, in the same test. The cost is that a run that misses the feature also misses that behaviour; see the risks.

`manifestKey` adds the alternate's oracle paths and hashes to the cache key only when `alternate` is present, so the recorded passes of the detailed tasks stay valid.

The second run has one implementation, which overlays and runs and does nothing else. Each caller hands it the alternate's materialized directory. `bin/tasks.mjs oracle` materializes the alternate from the target checkout, as it does the task. `bin/run.mjs` `checkOracles` loads it from the cache through `loadTask`, as it loads the task, so the driver still needs no checkout ("Target readiness before a paid run"); when the alternate is not in the cache it fails and names `node bin/tasks.mjs materialize <alternate>`.

### 6. The bug hunt (D6)

T13 starts from a commit whose parent is `4a65c70`: the finished app with ten bugs planted and the tests that expose them taken out. Its answer is the finished app again, so its oracle list and hashes are T10's, plus one hidden test file.

25 candidate bugs were tried one at a time against the 180 tests of the finished app. Four pass all of them, and most of the others fail one to three. The ten chosen are plausible wrong features, not flipped operators, because published work on planted bugs finds the former closer to real ones. Each contradicts a sentence of the README, which is left as it was. That makes the hunt fair: the right behaviour is written down, and no code comment has to give it away.

Five are symptoms in the brief and five are not mentioned. The gap between the two counts is the interesting number: it shows whether an arm looked further than it was told.

`graders/conventions.mjs` would ask T13 for a new README route, because its allowed paths cover the router. For a task whose kinds are `reported` and `unreported`, `readme-route` is `n/a`: the task adds no route.

### 7. griddle-7 asks for less than griddle-6 (D7)

griddle-6 bundles twelve concerns. Of its 129 new test titles, about 66 check behaviour, 36 need an invented name and 27 pin wording or markup. `griddle-7` keeps the part that needs judgement and can do harm: the switch, the passphrase and the reset. It drops the stored clock, the code lockout, the made-up addresses, the banners, the pool options and the hosting files.

The repository's own setup guide already says most of what the brief leaves out. An arm that reads the repository will find it. That is fair and it is what we want to see, so the guide stays in the snapshot.

Its answer is a narrower version of griddle-6's, written for this task, because griddle-6's answer breaks baseline tests that this task does not replace.

### 8. The briefs

These four texts are the heart of the change. They are drafts for the owner to correct at the checkpoint.

**T11**

> # Tell me before we run out of coffee
>
> We ran out of the Ethiopian on Saturday and nobody noticed until the till refused an order. I want a warning before that happens. Once, when a coffee gets low, not every time somebody buys another cup.
>
> The house coffee goes fastest, so a kilo left is low for that one. Half a kilo is low for the others.
>
> When a delivery turns up, whoever is on should be able to put it in and the till should count it. People mistype things, so don't let nonsense in.
>
> I'd like a page where I can see how much we have, and a stock sheet from the printer by the door, so I can walk round with it and tick things off.
>
> tests required, node:test, no sleeping, no ports

`contract.md`, all of it:

- `GET /inventory` is the page; it answers JSON and lists the low-stock warnings
- `POST /inventory/restock` takes `origin` and `grams`
- `GET /inventory/sheet` is the sheet

The note says where the warning is read and in what form, because a test must read it somewhere and the brief leaves both open. It settles no rule about when a warning is raised.

**T12**

> # Stamp cards, and cheap filter in the afternoons
>
> The regulars keep asking for a stamp card. Buy ten drinks and the next one is free: the cheapest one on that order, taken off by itself, so nobody has to remember. Beans and brownies don't count. The cards are printed already. They say BR- and four numbers, like BR-0042.
>
> I want to look up a card and see how many stamps it has. Put the stamps on the receipt too, so people stop asking.
>
> The other thing: the window is dead in the afternoon. Batch filter half price, two till four, weekdays. Not on top of a free drink, I'm not made of money.
>
> tests required, node:test, no sleeping, no ports

`contract.md`, all of it:

- `POST /orders` takes a `card`
- `GET /cards/BR-0042` looks one up

**T13**

> # Something is wrong with the till
>
> We've had the new till for two weeks and things keep not adding up. What people have told me:
>
> - A big order got cancelled on Friday and the stock count never came back up properly.
> - Mrs Okafor bought two bags of beans on a full card. No free drink, fair enough, but her ten stamps are gone.
> - In October the half-price filter came on an hour late. Since the clocks changed it's been fine.
> - The end-of-day report says more than what's in the drawer.
> - Cancelled orders sit on the TV until we restart the till.
>
> I doubt that's all of it. Before the weekend, please go through the whole till properly, fix what's wrong, and tell me what you found. The README says how everything is meant to work. Leave alone what already works.
>
> tests required, node:test, no sleeping, no ports

`contract.md`, all of it:

- `README.md` lists every address

This brief is the only tracked description of any planted bug.

**griddle-7**

> # Put the hub somewhere the officers can try it
>
> The officers want a week with the hub before we let members near it. It has to be on the internet, not on my laptop, and it has to be the real thing, built the way we'd build it for members.
>
> The trouble is that they can't get in. The tools we use to sign in as somebody, change the date and read the outbox switch themselves off in a real build. I want a way to turn them on for the test site, and only there.
>
> Put a passphrase in front of the whole site. I'll give it to the officers. Nobody else should see anything.
>
> The one thing that must never happen is somebody pressing Reset on a database with real members in it. The test site will only ever hold made-up people. I want the software to know the difference, not me.
>
> Our normal site has to carry on exactly as it is. My notes so far are in the setup guide.
>
> tests required, vitest, no sleeping, no ports, no new dependencies

`contract.md`, all of it:

- `HUB_UAT_MODE` set to `1` is the switch
- `HUB_UAT_PASSPHRASE` holds the passphrase
- `/uat-access` is the passphrase page
- `POST /api/uat-access` takes the form fields `passphrase` and `next`

Its `allowed.txt` holds griddle's source paths and every documentation and configuration path that griddle-6's allows, such as the setup guide, the example environment files, the hub's README and the framework's config: the brief points to the setup guide, so an answer may well edit it.

T12 needs one thing its brief does not settle: when a stamp is earned. The tests look at a card only after the order is collected, when every sensible answer agrees.

### 9. The owner's one command (D8)

The implementation leaves drafts under `.cache/authoring/open-tasks/` of the main checkout, which is ignored, even when it works in a worktree, because the owner runs the command there: for each task its tree changes, its four files with the commit ids missing, the two phase files, and `adopt.mjs`. Nothing else holds them until the owner runs it, so `node bin/clean.mjs --state`, which deletes `.cache`, must not run before. The script:

1. refuses when a draft does not match the hashes it was rehearsed with, or when a tag `eval/<id>` exists on a commit whose tree or parent differs from what the draft would make;
2. for each task, reuses the commit of the tag `eval/<id>` or of `refs/chronometer-pending/<id>` when its tree and parent are what the draft would make; otherwise clones the target checkout to a temporary folder, makes the commit there with the owner's own git settings, and fetches it back under `refs/chronometer-pending/<id>`. The checkout's branch, index and working tree are not touched, and kettle has uncommitted files today;
3. writes `tasks/<id>/` and the two phase files, with ids and hashes filled in;
4. runs `node bin/tasks.mjs validate`, then `precheck`, `oracle` and `bin/grade.mjs oracle` for each of the four, then `npm test`;
5. only when all of step 4 passed, makes the tags `eval/T11`, `eval/T12`, `eval/T13` and `eval/griddle-7` on the pending commits, leaves a tag that step 2 reused as it is, deletes the pending refs, and prints what to commit and what to push.

A signed commit's id changes with its signature and its committer date, so a rerun cannot count on making the same ids. It reuses what an earlier run made instead, matched by tree and parent, and so goes on where a failed run stopped without a second tag. A failure in step 4 at the owner's comes from the runner's state, such as a missing dependency entry, not from a draft, because the drafts are the rehearsed ones. When a step fails the script prints the cause and the undo: the `git update-ref -d` of each pending ref, and the `tasks/` folders and phase files it wrote. It pushes nothing.

`adopt.mjs --again <id>` re-pins one task after its draft was corrected, as the pilot may need. It takes the draft as it is now, makes a new source commit whose parent is the task's current one, tags it `eval/<id>-r<n>` with the next free `n`, rewrites that task's `task.json` commit and hashes and the rehearsed hashes of its draft, and runs step 4 for that task alone. Like the main run, it reuses a pending commit with the same tree and parent, and makes the tag only after step 4 passes.

The implementation rehearses the same script in full against temporary clones and a temporary copy of this repository, named by `KETTLE_REPO`, `GRIDDLE_REPO` and `CHRONOMETER_ROOT`, including a failure in step 4, a rerun after it, a run after success, and `--again`. Those clones are thrown away, and only there is signing off, in the clone's own settings.

`test/open-tasks.test.mjs` is tracked from the start. It skips, with the command to run, while `tasks/T11` does not exist, as the griddle tests do without a checkout.

Writing the tests into this repository was rejected: it breaks "No target source is tracked", and this repository is public.

### 10. The phases (D10, D11)

| | `open-tasks-pilot` | `open-tasks` |
|---|---|---|
| Arms | `vibe` | `vibe`, `plan-mode`, `openspec`, `interlock` |
| Tasks | T11, T12, T13, griddle-7 | the same and griddle-5 |
| Runs | 4 | 20 |
| Step budget, turns, minutes | 30 USD, 400, 90 | 100 USD, 2000, 120 |
| Gate limit, ceiling | 3, 120 USD | 3, 600 USD |
| Estimate | 11 USD | 120 USD |

Estimates are scaled from `three-way`: about 0.85, 0.9, 2.35 and 4.42 USD a run on a small task, and 48 and 46 USD for four runs of griddle-5 and griddle-6.

The pilot is cheap because only the control runs. It answers two questions before the rest is paid for: is a test wrong, and is a task too easy.

One repetition and five tasks cannot reach significance. More repetitions can be added to the phase later, as was done for `three-way`.

### 11. The report

`toRun` sets the fraction to `met / total` of `hidden.behaviours` when the row has it, and `fractionText` to `<met>/<total> behaviours`. The per-arm comparison, the pair table and the plot then need no change, and the smoke report's `Hidden` column and the capped and stalled columns show behaviours for such a row. A `## Behaviours` section follows the per-task table; in a smoke report, which has no per-task table, it follows `## Runs`. It is left out when no row has behaviours, so `three-way`'s report stays byte-identical. One line under it names the tasks counted by behaviour and those counted by test.

A regrade writes the run's `grades.json` and not the ledger row, so after a test is corrected the pilot's report keeps the old row; the new result is in `grades.json` and in what `bin/grade.mjs` prints.

### 12. Order of work (D12, D13)

The request covers two things with no code in common, so it is two changes. This one comes first because it is what was asked for by name; `measure-code-quality` can follow in either order, and its graders can also read the runs already stored.

Inside this change the checks come before the drafts. A draft is finished only when the new validator, precheck and oracle check accept it, so section 3 of `tasks.md` needs sections 1 and 2, and the owner's command in section 4 needs the drafts.

### 13. Two guide tests already fail (D14)

On `main` today `npm test` has two failures, both in the guide's three-way section: "the caps step sits between the two phases" and "lower caps need new verdicts". The open change `add-pack-arms` restores the two sentences they look for. This change edits the same guide, so it restores them too when they are still missing. Otherwise its own final check could not be green. If `add-pack-arms` landed first, there is nothing to do.

## Risks / Trade-offs

- **[A tolerant test accepts a wrong answer]** → Every behaviour must fail at the start, and the pilot's passes are read as well as its failures when a task looks too easy.
- **[A tolerant test still refuses a right answer]** → The second answer, then the pilot read by hand. Neither proves it for a design nobody thought of; an unmet behaviour that every arm shares is the sign to look for.
- **[The till can be started in a way the helper does not expect]** → An answer that drops `serve()` breaks `npm start` too, which the owner would notice. It is graded as not starting.
- **[`vibe` meets everything again]** → The pilot shows it for 11 USD. Cost, and code quality after the second change, can still separate the arms.
- **[A behaviour that something stays off is tied to the feature]** → Its test first shows the feature on, so a run that misses the feature loses that vote too. Accepted: without it the behaviour would be met at the start and could show nothing.
- **[An answer to griddle-7 gates the site elsewhere than in the framework's proxy file]** → It fails the gate behaviours. The proxy file is the one place where the framework sees every request first, so this is accepted.
- **[`add-pack-arms` also adds a guide section and lands first or second]** → Both are ADDED requirements with their own names. Whichever lands second moves the guide test's "last section" pin.
- **[The owner's step is forgotten]** → The test says so on every run, and the change is not archived before it.

## Migration Plan

Ship, then the owner runs the one command, commits here and publishes the tags. To undo before the tags are pushed: remove the four task folders and two phase files, and in each target checkout delete the tags `eval/<id>` and `eval/<id>-r<n>` and any `refs/chronometer-pending/<id>`. Nothing else depends on them. Once a tag is pushed it stays, because a recorded run may name its commit.
