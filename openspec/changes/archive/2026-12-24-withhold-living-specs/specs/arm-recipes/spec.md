# Spec Delta

## MODIFIED Requirements

### Requirement: Scaffold commit is the grading base
Each run SHALL check out the arm's declared work branch, if it has one. It SHALL then execute the arm's `setup.sh` in the fresh work directory. It SHALL append to `CLAUDE.md` the session note of the task's target, when the target has one (see `eval-targets`), then the target's note for a copy without the living specs, when the run's living specs are withheld and the target has that note, and then the arm's `CLAUDE.append.md`, and commit the result as `scaffold: <arm>`. That commit's SHA SHALL be recorded as the run's grading base. `vibe` and `plan-mode` SHALL scaffold nothing of their own but the autonomy block.

#### Scenario: Scaffold files are outside the scored diff
- **WHEN** the spec-kit arm's setup writes `.specify/`, `.claude/skills/speckit-*` and a one-line constitution
- **THEN** those files are in the scaffold commit, and the graded diff `<scaffold>..HEAD` does not contain them unless the arm edits them later

#### Scenario: Superpowers works on a named branch
- **WHEN** the superpowers arm, which declares branch `eval/{task}`, is scaffolded for task T3
- **THEN** the work directory is on branch `eval/T3` before the first step

#### Scenario: The session note comes before the arm's block
- **WHEN** any arm is scaffolded for a task of a target that has a session note
- **THEN** the committed `CLAUDE.md` holds the repository's own text, then the note, then the arm's block, with one blank line between them
- **AND** the graded diff holds none of the note

#### Scenario: The second note follows the session note
- **WHEN** an arm is scaffolded for a griddle task in a run whose living specs are withheld
- **THEN** the committed `CLAUDE.md` holds the repository's own text, then the session note, then the note for a copy without the living specs, then the arm's block, with one blank line between them
- **AND** the graded diff holds neither note

#### Scenario: A kept run has no second note
- **WHEN** an arm is scaffolded for a griddle task in a run whose living specs are kept, or in a phase without `livingSpecsFor`
- **THEN** the committed `CLAUDE.md` is byte-identical to the one the same recipe gave before this change
