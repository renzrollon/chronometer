# Spec Delta

## MODIFIED Requirements

### Requirement: Cleanup refuses while the harness is running
Before deleting, the cleanup SHALL look for a running harness command (`bin/run.mjs`, `bin/grade.mjs`, `bin/judge.mjs`, `bin/probe.mjs`, `bin/tasks.mjs`, `bin/doctor.mjs`, `bin/targets.mjs`, `bin/mutation.mjs`, `bin/review.mjs`, `bin/grid.mjs`, `bin/trial.mjs`, `bin/cards.mjs`, `bin/compare.mjs` or `targets/kettle/snapshot.mjs`) owned by the current user, reading each process's whole command line however long it is. When it finds one, or cannot list processes, it SHALL delete nothing, name the command or the reason, and exit 1. A dry run SHALL still list paths.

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

#### Scenario: A live comparison blocks deletion
- **WHEN** `node bin/compare.mjs spec-backed-4` is running between two of its steps and `node bin/clean.mjs --state --yes` starts
- **THEN** the cleanup deletes nothing, so the rows and runs its next step reads stay, names `bin/compare.mjs` and exits 1
