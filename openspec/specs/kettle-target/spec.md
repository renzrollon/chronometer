# kettle-target Specification

## Purpose
Produces the frozen kettle starting points the arms work on, without the answer key, and builds every kettle-derived grading file from a local checkout, so kettle source never enters this repository's history.

## Requirements

### Requirement: Baseline snapshot with the answer key stripped
The harness SHALL build the baseline snapshot from `git archive` of the kettle checkout at `demo-baseline`, which SHALL resolve to commit `18a56de`. It SHALL then remove every path on the strip list:
- `openspec/changes/open-the-second-counter/**`
- `docs/second-counter-brief.md`
- `.claude/skills/**`, `.claude/commands/**`
- `.claude/settings.json`, `.claude/autonomy.json`, `.claude/metrics/**`, `.claude/testing/**`
- `RECORDING.md`

It SHALL keep `src/`, `test/`, `package.json`, `CLAUDE.md`, `README.md`, `CHANGELOG.md`, `.gitignore`, `openspec/specs/**`, `openspec/config.yaml` and `openspec/initial-architecture.md`.

#### Scenario: Stripped paths are absent
- **WHEN** the baseline snapshot is built
- **THEN** none of the strip-list paths exists in it, and an empty `.claude/` directory is absent too

#### Scenario: Kept paths are byte-identical to the tag
- **WHEN** the baseline snapshot is built
- **THEN** every kept file's content hash equals the hash of the same path at `demo-baseline`

#### Scenario: Tag drift refuses the build
- **WHEN** `demo-baseline` in the configured kettle checkout resolves to a commit other than `18a56de`
- **THEN** the build fails and names both commits

### Requirement: Snapshot carries no kettle history
A snapshot SHALL be a plain file tree with no `.git` directory, and the harness SHALL NOT copy kettle's history, tags or reflog into any run.

#### Scenario: A run cannot reach the feature commit
- **WHEN** a run's work directory has been initialised from a snapshot
- **THEN** `git cat-file -e 4a65c70` fails inside it

### Requirement: Wiring snapshot for T9
The harness SHALL build a second snapshot for T9: the baseline snapshot plus the oracle files of T1 through T8, copied from `4a65c70`.

#### Scenario: Wiring snapshot holds the slices but not the wiring
- **WHEN** the T9 snapshot is built
- **THEN** it contains every T1–T8 oracle file at its `4a65c70` content. `src/orders.mjs`, `src/router.mjs`, `src/server.mjs` and `src/till.mjs` still have their baseline content (`src/till.mjs` is absent).

### Requirement: Kettle-derived files are materialized, never committed
Hidden test files, oracle patches and snapshots SHALL be built on demand from the kettle checkout named by `KETTLE_REPO`, defaulting to `~/IdeaProjects/kettle`, into a gitignored cache. Each materialized file SHALL be verified against the content hash recorded in its task manifest. This repository SHALL NOT track any file whose content comes from kettle's `src/` or `test/`.

#### Scenario: Hash mismatch refuses to materialize
- **WHEN** a hidden test file read from the kettle checkout hashes differently from its manifest entry
- **THEN** materialization fails for that task, names the path and both hashes, and leaves no partial output in the cache

#### Scenario: Missing kettle checkout is reported, not guessed
- **WHEN** `KETTLE_REPO` does not point at a git repository containing `4a65c70`
- **THEN** every command that needs kettle exits non-zero and names the path it tried

#### Scenario: Repository tracks no kettle source
- **WHEN** the test suite lists the files tracked by this repository
- **THEN** no tracked path is under the materialization cache, and no tracked file is byte-identical to a file under kettle's `src/` or `test/` at `4a65c70`
