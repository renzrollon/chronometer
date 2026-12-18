# Spec Delta

## MODIFIED Requirements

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
  - the static tools `eslint` and `jscpd`, and not `knip`;
  - the check commit `6b26065a381bab5cd992b66032c348a8c4177341`

#### Scenario: The catalog holds griddle tasks beside kettle's
- **WHEN** the catalog validator runs after this change
- **THEN** it reports sixteen tasks, ten of target `kettle` and six of target `griddle`, and two declared targets

#### Scenario: The check commit keeps its snapshot and its dependency entry
- **WHEN** `targets/griddle/target.json` is compared with the one shipped before this change
- **THEN** only its static tools differ, so the check-commit snapshot and its dependency entry keep their ids
