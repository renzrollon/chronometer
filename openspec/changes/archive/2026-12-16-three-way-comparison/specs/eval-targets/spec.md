# Spec Delta

## ADDED Requirements

### Requirement: Griddle declaration
The harness SHALL ship a declaration for `griddle`, the codename of a private repository, with the facts the first scenario lists. Griddle's tasks are defined by `task-catalog`, and the phases that use them by `eval-report`.

#### Scenario: The declaration's facts
- **WHEN** the catalog validator reads `targets/griddle/target.json`
- **THEN** it validates and gives:
  - the checkout from `GRIDDLE_REPO`, defaulting to `~/IdeaProjects/griddle`;
  - the project directory `hub` and the Node floor 26;
  - install by `npm ci` with lifecycle scripts off;
  - the runner `vitest`, with runnable tests `hub/src/**/*.test.ts` and `hub/test/**/*.test.ts`;
  - `hub/package-lock.json` and `hub/vitest.config.ts` frozen;
  - `hub/test/**` and `hub/src/**/*.test.ts` required in every task's allowed paths;
  - no static tools;
  - the check commit `6b26065a381bab5cd992b66032c348a8c4177341`

#### Scenario: The catalog holds griddle tasks beside kettle's
- **WHEN** the catalog validator runs after this change
- **THEN** it reports sixteen tasks, ten of target `kettle` and six of target `griddle`, and two declared targets

#### Scenario: The check commit keeps its snapshot and its dependency entry
- **WHEN** `targets/griddle/target.json` is compared with the one shipped before this change
- **THEN** only its required allowed paths differ, so the check-commit snapshot and its dependency entry keep their ids

### Requirement: A target's session note
A target MAY have a session note, `targets/<name>/CLAUDE.append.md`, read from the directory its declaration came from. The note SHALL be the same for every arm, and SHALL NOT name an arm or favour one. Kettle SHALL have none.

#### Scenario: Every arm gets the same note
- **WHEN** the four arms of the comparison are scaffolded for one griddle task
- **THEN** the text between the repository's own instructions and the arm's block is byte-identical in all four

#### Scenario: A target without a note changes nothing
- **WHEN** an arm is scaffolded for a kettle task
- **THEN** the committed `CLAUDE.md` is byte-identical to the one the same recipe gave before this change

#### Scenario: The snapshot still equals its commit
- **WHEN** a griddle snapshot is built
- **THEN** its instruction file is byte-identical to the starting commit's, and the note is in no snapshot

### Requirement: Griddle's session note
Griddle SHALL have a session note. It SHALL say that the section of griddle's instruction file that prescribes a workflow does not apply in the session, and that every other rule of the file does.

#### Scenario: An arm with no spec step may implement on griddle
- **WHEN** `vibe` or `plan-mode` is scaffolded for a griddle task
- **THEN** the work tree's `CLAUDE.md` says that a plain request may be implemented directly, with no spec first, after the section that tells the reader to work spec-first

#### Scenario: A workflow command is still followed
- **WHEN** `openspec` or `interlock` is scaffolded for a griddle task
- **THEN** the same note says that a prompt which starts a workflow command is followed to that command's end

## MODIFIED Requirements

### Requirement: Kettle results are unchanged
The kettle declaration SHALL reproduce the behaviour kettle had before targets were declared. Its snapshots SHALL keep their paths and content hashes, a recorded oracle pass SHALL still be reused, and regrading a stored kettle run SHALL give the same status and the same recorded numbers for every criterion. There are two exceptions:
- a rule that `outcome-grading` itself restates for every target: the two cases that are not a lost line under integrity, and the cases in which a conventions check is `n/a` or `unobserved`;
- the allowed paths of T5 and T8, which gain `src/server.mjs` (see `task-catalog`), so the scope of a run that edited that file changes.

#### Scenario: Snapshot hashes are the same
- **WHEN** the baseline and wiring snapshots are built from the same kettle checkout before and after this change
- **THEN** each has the same content hash, at `.cache/kettle/snapshots/baseline` and `.cache/kettle/snapshots/wiring`

#### Scenario: A recorded oracle pass is reused
- **WHEN** a kettle task's oracle check passed before this change and neither its manifest hashes nor its snapshot changed
- **THEN** the next oracle check reuses that pass without rerunning the suite

#### Scenario: A stored run regrades the same
- **WHEN** a kettle run that neither exception touches, graded before this change, is graded again
- **THEN** every criterion has the same status and the same counts as before

#### Scenario: A restated grading rule may change a regrade
- **WHEN** a stored kettle run whose only integrity violation was an import line that gained names, by an arm that was not asked to commit, is graded again
- **THEN** its integrity is `pass` and its "arm committed" is `n/a`, and every other criterion has the same status and the same counts as before

#### Scenario: A wider allowed list changes the scope of a regrade
- **WHEN** a stored T5 run whose only out-of-scope file was `src/server.mjs` is graded again
- **THEN** its scope is `pass` with 0 out-of-scope files, and its total added and removed lines are the same as before

## REMOVED Requirements

### Requirement: Griddle is a declared target
**Reason**: It said the harness ships no griddle task and no phase that uses one. This change ships six griddle tasks and two phases that use them.
**Migration**: The declaration's facts move unchanged to "Griddle declaration". The tasks are in `task-catalog` "Griddle tasks", and the phases in `eval-report` "Three-way phases are shipped".

### Requirement: Kettle-only parts refuse other targets
**Reason**: The judge is now target-aware. It judges a run against the conventions of the run's own target.
**Migration**: `judged-grading` "Target-aware judging" keeps the safe half of this rule: a run of a target that gives no conventions for the judge is still left unjudged, with its target named, and kettle's conventions are never applied to it.
