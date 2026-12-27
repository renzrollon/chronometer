# Proposal

## Why

The owner wants the spec-driven arms (`openspec`, `interlock`) to work from living specs that `vibe` and `plan-mode` do not have, because that is how the workflows differ in real use. Today the harness gives every arm the same tree, and for griddle that tree already holds the living specs: 22 or 23 capability specs and the archived changes that repeat them. So the arms that are not built on specs have had the reference all along.

A phase needs a way to withhold those specs from some arms, and the report needs to say that it did. Without the second part, a lead of the spec arms would read as a workflow result when it is the workflow and the specs together.

This is the first of two changes. The second adds the larger griddle task that leans on the specs, its fairness rules and its phases, and builds on this one.

## What Changes

**Declaring it**

- A target may declare `livingSpecDirs`: the directories that hold its living specs. Griddle declares `openspec`. Kettle declares none and does not change.
- A phase may set `livingSpecsFor`: the arms of the phase that keep those directories. Every other arm of the phase starts without them. An empty list withholds from every arm, and a list of every arm withholds from none. A phase without the key runs as it does today.
- No arm recipe changes, so no recipe hash changes and no probe has to be rerun.

**The tree an arm starts from**

- The withheld directories are removed from the unpacked copy before the `baseline` commit. No commit, object or file of the work repository holds them, so an arm cannot read them back from history. The snapshot itself is not touched and stays one per task.
- A target may have a second note for a copy without the living specs. Griddle gets one: its instruction file points at `openspec/`, and an arm whose copy lacks the folder is told so. The note names no arm and gives no advice on how to work.

**Recording and refusing**

- Every row and `meta.json` records `livingSpecs`: `kept` or `withheld` and the directories, or null when there was nothing to keep or withhold.
- A stored run rebuilds to the tree it started from, and grading still refuses a baseline that does not match.
- In a withheld run, a file under a withheld directory is the workflow's own: scope counts it as an artifact, and the judge does not see it. The OpenSpec CLI writes `openspec/config.yaml` again when it starts a change in such a copy, so scope would otherwise fail only for an arm that works with OpenSpec.
- The driver refuses, before any run: a list that names an arm outside the phase; the key without version 2 of the graders' rules; a phase in which no task has a living-spec directory; and a phase whose earlier rows record another state for the same arm and task.

**The report**

- When some arms kept the specs and others did not, the header says so in one statement, and every table caption of the phase holds the label `unequal inputs`.
- The header's griddle confound, which today says that every arm has the living specs, is replaced for such a phase by a statement that matches what ran. It also names the one test of the target that is skipped when the specs are absent.
- A phase without withheld rows renders byte-identical to today.

**Left out**

- The larger griddle task, the rule for what its hidden tests may rest on, and the phases that use the key. They are the second change.
- The per-run summary. It compares nothing; the state is on the row.
- Kettle's living specs. The request names griddle.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-driver`: a phase key that names the arms that keep a target's living specs, the row and `meta.json` field that records it, the refusals that guard it, and the end-of-run capture that a stored run is rebuilt from.
- `run-isolation`: the `baseline` commit of a withheld run holds none of the withheld directories, and a stored run rebuilds to the same tree.
- `eval-targets`: a target declares its living-spec directories and may have a note for a copy without them; the scenario that every arm's instruction text is identical is narrowed to phases that withhold nothing.
- `arm-recipes`: the scaffold commit places the second note between the session note and the arm's block.
- `eval-report`: the unequal-inputs statement and label, and a griddle confound that follows the rows.
- `outcome-grading`: in a withheld run, every changed path under a withheld directory is an artifact.
- `judged-grading`: the judge sees no file under a directory that was withheld from the run.

## Impact

- **Driver:** `bin/run.mjs` (run preparation, preconditions, the row, `meta.json`), `lib/workdir.mjs` (baseline and rebuild), `lib/scaffold.mjs`, `lib/phase.mjs`, `lib/ledger.mjs`, and one new module that decides a run's state.
- **Targets:** `lib/targets.mjs` (the new field and the second note), `targets/griddle/target.json`, a new `targets/griddle/CLAUDE.withheld.md`.
- **Report:** `bin/report.mjs`.
- **Grading and the judge:** `lib/artifact-paths.mjs`, `graders/scope.mjs`, `lib/grade-run.mjs`, `lib/judge-prep.mjs` and `bin/judge.mjs`, for withheld runs only.
- **Unchanged on purpose:** every arm recipe, every snapshot and its id, the oracle cache, the chain probes, the oracle run, the grade and the judge's input of every run that is not withheld, every phase file that exists, and `fair-tasks` with its plan.
- **Docs:** `README.md` (the phase keys), `CHANGELOG.md`.
- **Dependencies:** none. Node standard library only.
