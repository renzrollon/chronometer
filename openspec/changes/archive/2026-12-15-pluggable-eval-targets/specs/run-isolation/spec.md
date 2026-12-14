# Spec Delta

## ADDED Requirements

### Requirement: Dependency copy per run
When a task's target declares an install, the driver SHALL place a dependency copy (see `eval-targets`) in the run's work tree after the `baseline` commit and before the arm's scaffold. The `baseline` commit SHA SHALL NOT depend on the copy. A copy that fails SHALL end the run as a setup failure (see `run-driver`).

#### Scenario: Baseline is the same with and without dependencies
- **WHEN** the same snapshot is initialised once for a run that gets a dependency copy and once for grading without one
- **THEN** both `baseline` commits have the same SHA

#### Scenario: A failed copy starts no step
- **WHEN** the dependency copy fails while a run's work tree is prepared
- **THEN** no step spawns, and the row is `harness_failure` with reason `setup: dependency copy failed`

#### Scenario: A target with no install gets nothing extra
- **WHEN** a run on kettle starts
- **THEN** its work tree holds exactly the snapshot's files and the `.git` directory before the arm's scaffold runs

### Requirement: The driver never commits the dependency copy
The driver's own commits, the scaffold and the end-of-run commit, SHALL never add the dependency directory, whatever the target's ignore rules say and whatever the arm did to the work tree's ignore files. A run whose own commits hold a path under the dependency directory fails integrity (see `outcome-grading`).

#### Scenario: Dependencies never reach the capture
- **WHEN** a run on a target that declares an install finishes, the arm committed nothing under the dependency directory, and the target's own ignore file does not list that directory
- **THEN** `diff.patch` and `run.bundle` hold no path under the dependency directory

#### Scenario: An arm that removes the ignore rule changes nothing
- **WHEN** an arm deletes every ignore rule in its work tree and leaves the tree dirty
- **THEN** the driver's end-of-run commit holds no path under the dependency directory
