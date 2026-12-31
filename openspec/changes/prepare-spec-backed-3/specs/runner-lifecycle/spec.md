# Spec Delta

## MODIFIED Requirements

### Requirement: Harness leftovers are listed before anything is removed
`node bin/clean.mjs` SHALL list the harness's leftover scratch: the entries matching the harness's own name patterns directly under each work root in scope (`work-*`, `work-*.arm`, `chrono-materialized-*`, `chrono-oracle-*`, `doctor-*`) and under the system temporary directory (`chrono-cfg-*`, `chrono-judge-*`, `chrono-oracle-*`, `chrono-report-*`, `chrono-jscpd-*`, `chronometer-grade`, `chronometer-probes`, `chronometer-mutation`, `chronometer-review`, `chronometer-trial`). With `--state` it SHALL also list `.cache/`, `runs/`, `results/` and the probe outputs under the harness root. Without `--yes` it SHALL list each entry with its size, counting a file with several hard links once, and SHALL delete nothing. With `--yes` it SHALL list the entries without measuring them, saying the size was not measured.

#### Scenario: A dry run deletes nothing
- **WHEN** `node bin/clean.mjs --state` runs without `--yes`
- **THEN** it prints every matching path with its size, says nothing was deleted, and every listed path still exists

#### Scenario: A hard-linked tree is not counted per link
- **WHEN** a leftover holds one 4 KiB file under two hard links
- **THEN** its listed size counts those 4 KiB once

#### Scenario: A deleting run does not measure
- **WHEN** `node bin/clean.mjs --yes` runs
- **THEN** it lists the paths it will delete with `size not measured (--yes)` and walks no tree before deleting

#### Scenario: Results stay unless asked for
- **WHEN** `node bin/clean.mjs --yes` runs without `--state`
- **THEN** `results/`, `runs/`, `.cache/` and the probe outputs are untouched

#### Scenario: Scratch of an interrupted mutation measurement is removed
- **WHEN** an interrupted `bin/mutation.mjs` left `chronometer-mutation/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted review is removed
- **WHEN** a `bin/review.mjs` that was killed left `chronometer-review/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted grid is removed
- **WHEN** a `bin/grid.mjs` that was killed left the copies of its cells under `chronometer-review/`, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

#### Scenario: Scratch of an interrupted pack is removed
- **WHEN** a `bin/trial.mjs pack` or `grade` that was killed left `chronometer-trial/` under the system temporary directory, and `node bin/clean.mjs --yes` runs
- **THEN** it lists that folder and removes it whole

### Requirement: Cleanup refuses while the harness is running
Before deleting, the cleanup SHALL look for a running harness command (`bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/targets.mjs`, `bin/mutation.mjs`, `bin/review.mjs`, `bin/grid.mjs`, `bin/trial.mjs`, `bin/cards.mjs` or `targets/kettle/snapshot.mjs`) owned by the current user, reading each process's whole command line however long it is. When it finds one, or cannot list processes, it SHALL delete nothing, name the command or the reason, and exit 1. A dry run SHALL still list paths.

#### Scenario: A live phase blocks deletion
- **WHEN** `node bin/run.mjs phases/plan-mode-smoke.json` is running and `node bin/clean.mjs --yes` starts
- **THEN** the cleanup deletes nothing, names the running command and exits 1

#### Scenario: A live install or self-test blocks deletion
- **WHEN** `node bin/targets.mjs selftest griddle` or `node bin/targets.mjs install griddle` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, names `bin/targets.mjs` and exits 1

#### Scenario: A live mutation measurement blocks deletion
- **WHEN** `node bin/mutation.mjs fair-tasks` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the trees it tests and the runs it reads and writes stay, names `bin/mutation.mjs` and exits 1

#### Scenario: A live review blocks deletion
- **WHEN** `node bin/review.mjs spec-backed --ceiling-usd 50` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the directory a paid call reads, the stored `review.json` files and the checklists stay, names `bin/review.mjs` and exits 1

#### Scenario: A live grid blocks deletion
- **WHEN** `node bin/grid.mjs spec-backed-3` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the copies its cells run in, the `review.json` files it reads and the grid it writes stay, names `bin/grid.mjs` and exits 1

#### Scenario: A live trial or card command blocks deletion
- **WHEN** `node bin/trial.mjs grade` or `node bin/cards.mjs draw spec-backed` is running and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, names the running command and exits 1
