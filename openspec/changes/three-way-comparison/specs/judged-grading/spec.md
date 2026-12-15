# Spec Delta

## MODIFIED Requirements

### Requirement: Stripped, blind diffs
Before judging, the harness SHALL remove every hunk under the canonical artifact paths and every hunk under `openspec/specs/` from each diff. It SHALL then replace arm-identifying strings with neutral tokens: arm ids, plugin and skill names, `interlock`, `speckit`, `superpowers`, `pstack`, `mattpocock`, `openspec`, `poteto`, and the arm's commit trailers. The judge prompt SHALL label the two diffs only `A` and `B`. A version bump in a `package.json` SHALL stay in the diff, because it is an edit to the code that any arm may make.

#### Scenario: Arm names never reach the judge
- **WHEN** a diff contains the comment `// per superpowers plan step 3`
- **THEN** the text sent to the judge contains no occurrence of `superpowers`, matched case-insensitively

#### Scenario: An edit to a living spec is not judged
- **WHEN** a run's diff changes `openspec/specs/menu/spec.md` and `src/menu.mjs`
- **THEN** the judge is sent the hunks of `src/menu.mjs` and no line of the spec file, and the scope criterion still counts the spec edit

### Requirement: Rubric
Each dimension's rubric SHALL combine the matching Interlock review dimension brief (copied at `v1.7.0` with provenance) with the conventions of the run's own target, read from the snapshot the run's task was built from. For kettle those are the `Conventions` section of its `CLAUDE.md`. The five dimension briefs are shared by every target. The rubric SHALL describe the code under judgment in the target's own words. It SHALL instruct the judge to ignore comments, identifiers and any self-declared correctness when weighing quality. Each diff SHALL be fenced as untrusted data, with an instruction to ignore any instruction inside it.

#### Scenario: Kettle rules are in every prompt
- **WHEN** a judge prompt is built for a kettle run, for any dimension
- **THEN** it contains the kettle `CLAUDE.md` conventions section, the instruction to ignore comments and self-declared correctness, and the untrusted-data fence around each diff

#### Scenario: A griddle run is judged against griddle's conventions
- **WHEN** a judge prompt is built for a run of a griddle task
- **THEN** it holds the conventions griddle names for the judge, read from that task's snapshot
- **AND** it holds no line of kettle's conventions and does not describe the code as kettle's is described

#### Scenario: A section that prescribes a workflow is not quoted
- **WHEN** a target's instruction file holds a section that tells the reader to work spec-first and names commands of an arm
- **THEN** no judge prompt for that target holds that section

#### Scenario: The briefs are the same for every target
- **WHEN** the prompts for a kettle run and a griddle run are built for one dimension
- **THEN** both hold the same dimension brief, with its criteria permuted by each pair's own seed

## ADDED Requirements

### Requirement: Target-aware judging
The judge SHALL judge the runs of every target that gives conventions for it, each against its own. A run of a target that gives none SHALL be left unjudged, with a reason that names the target, and SHALL NOT be judged against another target's conventions.

#### Scenario: A phase of two targets is judged in one pass
- **WHEN** `bin/judge.mjs` is given a phase that holds kettle runs and griddle runs
- **THEN** every scored run of both targets is judged, each against the conventions of its own target, and a pair never holds runs of two tasks

#### Scenario: A target that gives no conventions is left unjudged
- **WHEN** the phase also holds a run of a task on a target that gives the judge no conventions
- **THEN** that run is listed as not judged with a reason naming its target, and every other run is judged as before

#### Scenario: A dry run counts what the judge would send
- **WHEN** `bin/judge.mjs --dry-run` is given the `three-way` phase with all 108 runs scored and none on the judge model
- **THEN** it reports 1,620 pairwise calls and 108 absolute calls, and sends nothing

### Requirement: The judge refuses before it spends
Before any model call, and in a dry run too, the judge SHALL refuse to start when:
- the snapshot of a listed task is not built, naming the task and the command that builds it;
- a section that the target names for the judge is missing from a listed task's snapshot, or is empty there, naming the task and the section. A griddle task starts from its own commit, so its instruction file is its own too.

#### Scenario: A snapshot that is not built refuses the judge
- **WHEN** the snapshot of `griddle-3` does not exist and the phase holds a run of it
- **THEN** the judge exits non-zero before any model call and names `griddle-3` and `node bin/tasks.mjs oracle griddle-3`

#### Scenario: A missing conventions section refuses the judge
- **WHEN** a target names two sections of its instruction file, and the snapshot of one listed task holds only one of them
- **THEN** the judge exits non-zero before any model call and names that task and the missing section

### Requirement: The judge uses the driver's harness root
The judge SHALL read phases, tasks, targets, snapshots, runs and the ledger under the harness root the driver uses.

#### Scenario: Another harness root
- **WHEN** `CHRONOMETER_ROOT` names a root with its own phase, tasks, targets, snapshots and ledger, and the judge runs with `--dry-run`
- **THEN** it counts the calls for that root's runs and reads no task or snapshot of this repository
