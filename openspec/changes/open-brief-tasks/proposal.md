# Proposal

## Why

The three-way phase compared spec-driven workflows with plain prompting on tasks whose briefs are already specs. T5 and T8 hand over module paths, signatures and return shapes, and griddle-6 is 16 KB of exact headers, markup and wording. Nothing was left to specify, so every arm wrote the same design, and a spec step could only lose detail (`docs/three-way-results.md`, sections 2 and 8). People do not ask for software that way, least of all for small jobs.

This change adds tasks that read like a person wrote them, grades them by behaviour instead of by name, and adds a task that counts how many planted bugs an arm finds and fixes.

It is the first of two. The second, `measure-code-quality`, makes complexity, duplication and judged design a result of their own. The two share no code.

## What Changes

**Open tasks**

- A task can declare itself `open`: a short brief in the owner's words with no file, function or signature in it, and an interface note of at most eight list items, each a name such as an address the iPad already calls.
- The hidden tests of an open task use only entry points that exist before the arm starts. On kettle that is the till's own start function, so any module layout can pass, and a feature that was built but never wired in fails.
- The tests check behaviour. They accept any success or refusal code and find values by meaning, unless the repository already states the exact form.

**Behaviours instead of test counts**

- An open task lists its behaviours by id, each marked as stated in the brief or implied by it. For the bug hunt each is a planted bug, marked as reported by the owner or not.
- A behaviour counts as met when all its tests pass. The share of behaviours met is the run's correctness figure, so six tests of one thing no longer outweigh one test of another. The report shows stated and implied, or reported and unreported, side by side.

**Four new tasks**

| New task | Comes from | What the owner asks for |
|---|---|---|
| T11 | T5 | a warning before a coffee runs out, deliveries, a stock sheet |
| T12 | T8 | stamp cards and a half-price filter in the afternoon |
| T13 | new | "things keep not adding up": ten bugs planted in the finished till, five of them reported as symptoms |
| griddle-7 | griddle-6 | a test site for the officers that cannot hurt real data; narrower than griddle-6 |

- T5, T8 and griddle-6 keep their detailed contracts and stay in the catalog, because T9 and T10 are built from T5's and T8's files and 27 published runs carry their ids. They are in no new phase.

**Two safeguards against unfair tests**

- Every behaviour must fail on the starting code, so none is free.
- Where a second, differently built answer exists, the tests must pass on it too, so they do not favour one design.

**Two phases**

- `open-tasks-pilot`: `vibe` alone on the four new tasks. It finds a wrong test, or a task that is too easy, for an estimated 11 USD.
- `open-tasks`: the four arms of `three-way` on the four new tasks and griddle-5, which keeps its detailed contract as the point of comparison. 20 runs, an estimated 120 USD.

**One step for the owner**

- The new tests, answers and planted bugs are commits in kettle and griddle, because this repository tracks no target source. The implementation prepares them; the owner runs one command that signs them there and pins them here.

**Not in this change**

- Any paid run, and any quality measure (the second change).
- Edits to T5, T8, griddle-6, the published phases or their results.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `task-catalog`: open tasks, their briefs, interface notes, entry points, behaviours and checks; the four new tasks; what stays true of the detailed ones; the oracle check and the contract comparison, narrowed or widened for open tasks.
- `outcome-grading`: behaviours met, recorded beside the hidden test counts.
- `eval-report`: the table of behaviours, the correctness figure of a task that declares them, and the two shipped phases.
- `operator-guide`: the open-task phases from an existing runner, and what to do with the pilot's result.

## Impact

- **Code:** `lib/catalog.mjs`, `targets/kettle/rules.mjs`, `targets/griddle/rules.mjs`, `lib/hidden-imports.mjs`, `bin/tasks.mjs`, `graders/hidden.mjs`, `graders/conventions.mjs`, `lib/grade-run.mjs`, `bin/run.mjs`, `bin/report.mjs`.
- **Tasks and phases:** `tasks/T11`, `tasks/T12`, `tasks/T13`, `tasks/griddle-7`, `phases/open-tasks-pilot.json`, `phases/open-tasks.json`.
- **Target repositories:** one tag per new task, made by the owner. The runner gets them as it gets every other ref.
- **Docs:** `docs/operator-guide.md`, `README.md`, `CHANGELOG.md`.
- **Existing results:** unchanged. A task without behaviours grades and reports as before.
- **Statistics:** five tasks cannot reach p < 0.05 (the smallest possible p is 0.0625), so the report will call the comparison underpowered, as it did for `three-way`.
