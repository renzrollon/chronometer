# Spec Delta

## MODIFIED Requirements

### Requirement: Fresh repository per run
Each run SHALL work in a new directory created from the task's snapshot by unpacking it, running `git init`, and making one commit named `baseline`. The work directory SHALL NOT be a git worktree, SHALL have no remotes, SHALL share no object store with any other repository, and SHALL resolve outside this repository. The driver's own git commands SHALL run with global and system git configuration disabled. Building the same snapshot then always gives the same `baseline` commit SHA.

When a run's living specs are withheld (`run-driver`, "Living specs for named arms"), the withheld directories SHALL be removed from the unpacked copy before `git init`, so that no commit, object or file of the work directory holds a path under them. The snapshot itself SHALL NOT change. Building the same snapshot with the same withheld directories always gives the same `baseline` commit SHA, and building it with none gives the SHA it gave before this change.

#### Scenario: History holds only the baseline before the scaffold
- **WHEN** a run's work directory has been created and before the arm's scaffold runs
- **THEN** `git log --all` there lists exactly one commit, `git remote` prints nothing, and `.git` is a directory, not a file

#### Scenario: Baseline commit is reproducible
- **WHEN** the same snapshot is initialised twice, and the user's global git config sets `commit.gpgsign=true`
- **THEN** both `baseline` commits have the same SHA

#### Scenario: Work root inside this repository is refused
- **WHEN** the configured work root resolves, after following symlinks, to this repository or a path inside it
- **THEN** the driver refuses to start and names the resolved path

#### Scenario: Withheld directories are in no commit
- **WHEN** a work directory has been created with `openspec` withheld
- **THEN** it holds no path under `openspec/`, `git ls-tree -r` of its `baseline` commit lists none, and `git log --all` lists exactly one commit

#### Scenario: Two groups have two baselines
- **WHEN** the same snapshot is initialised once with `openspec` withheld and once with nothing withheld
- **THEN** the two `baseline` commits have different SHAs, and the second equals the SHA the snapshot gave before this change

#### Scenario: A withheld baseline is reproducible
- **WHEN** the same snapshot is initialised twice with `openspec` withheld
- **THEN** both `baseline` commits have the same SHA

#### Scenario: The snapshot is left whole
- **WHEN** a work directory has been created with `openspec` withheld
- **THEN** the snapshot it was unpacked from still holds every file under `openspec/`, byte for byte

## ADDED Requirements

### Requirement: A stored run rebuilds to the tree it started from
Rebuilding a stored run SHALL remove the directories that its `meta.json` records as withheld before making the `baseline` commit, and SHALL refuse, as before, when the rebuilt SHA differs from the recorded one. A `meta.json` whose `livingSpecs` is absent, null or `kept` SHALL rebuild from the whole snapshot. A directory that is absolute or leaves the work directory, and a record of any other shape, SHALL be refused before anything is created or removed.

#### Scenario: A withheld run is graded
- **WHEN** a stored run whose `meta.json` records `openspec` as withheld is rebuilt for grading
- **THEN** the rebuilt `baseline` has the recorded SHA, the checkout holds no path under `openspec/` that the arm did not create, and the graders run

#### Scenario: A run from before the field
- **WHEN** a stored run whose `meta.json` holds no `livingSpecs` is rebuilt
- **THEN** it rebuilds from the whole snapshot to its recorded `baseline`, as before this change

#### Scenario: A record that does not match the tree
- **WHEN** the `meta.json` of a withheld run is edited to record `kept`
- **THEN** the rebuild refuses with a baseline mismatch that names both SHAs, and nothing is graded

#### Scenario: A directory that leaves the work directory
- **WHEN** a `meta.json` records a withheld directory of `../other` or an absolute path
- **THEN** the rebuild refuses, names the entry, and creates and removes nothing

#### Scenario: A malformed record
- **WHEN** a `meta.json` holds a `livingSpecs` with an unknown state, with directories that are not a list of strings, or with an empty list
- **THEN** the rebuild refuses and names `livingSpecs`, before anything is created
