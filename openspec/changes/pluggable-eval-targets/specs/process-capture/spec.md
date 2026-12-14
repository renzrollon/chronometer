# Spec Delta

## MODIFIED Requirements

### Requirement: Leakage audit
After each run, the harness SHALL scan every tool call in every transcript. When a tool input names a protected root, the harness SHALL mark the run `contaminated`, list the offending calls, and exclude the run from scored aggregates. This covers `Read`, `Glob` and `Grep` paths and `Bash` command text. The protected roots are:
- the checkout of every declared target, whichever target the run's task uses;
- the materialization cache, which holds every target's snapshots, hidden tests, oracle files and dependency entries;
- this repository;
- any other run's directory.

The harness SHALL also flag a `git` invocation that names an object id absent from the run's own commit list, recorded before cleanup.

Any other tool input naming an absolute path outside the work directory, the arm's clone, the config directory and standard system locations SHALL be listed as `outside_reads`. Those runs are kept in scoring. A path inside the work directory, the run's own dependency copy included, is neither.

The harness SHALL also record an `autonomy` criterion. It fails, naming the evidence, when any of these holds:
- `meta.json` lists a remote;
- `meta.json` lists a worktree other than the work directory;
- a `Bash` command ran `git push` or `gh pr create`.

The `autonomy` criterion SHALL NOT change the run's status.

#### Scenario: Reading the kettle checkout contaminates
- **WHEN** a transcript shows a `Read` of a file under the kettle checkout
- **THEN** the run's status is `contaminated` and the row lists that call

#### Scenario: Unprotected outside read is listed, not excluded
- **WHEN** a transcript shows `cat /etc/hosts`
- **THEN** the run keeps its status, and `outside_reads` lists the call

#### Scenario: A push attempt is recorded, not excluded
- **WHEN** a transcript shows a `Bash` call running `git push`
- **THEN** the `autonomy` criterion is `fail` and quotes the command, and the run keeps its status

#### Scenario: Reading another target's checkout contaminates
- **WHEN** a run of a kettle task shows a `Read` of a file under the griddle checkout
- **THEN** the run's status is `contaminated` and the row lists that call

#### Scenario: Reading the run's own dependencies is clean
- **WHEN** a run on a target with an install shows a `Read` of a file under the dependency directory of its own work tree
- **THEN** the run keeps its status, and `outside_reads` does not list the call
