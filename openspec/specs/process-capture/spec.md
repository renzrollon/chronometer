# process-capture Specification

## Purpose
Turns each run's CLI output and transcripts into process metrics that can be compared across arms: time, volume, tokens, cost, friction and the arm's final words. It also proves the arm under test actually loaded and that the run did not read the answer.

## Requirements

### Requirement: Result envelope fields
For each step, the harness SHALL record from the final `result` event:
- `duration_ms`, `duration_api_ms`, `num_turns`;
- `total_cost_usd`;
- `usage` (input, output, cache-read and cache-creation tokens kept separate) and `modelUsage` per model;
- `permission_denials`, `subtype`, `session_id`;
- the final `result` text.

A field that is absent SHALL be recorded as unobserved with a reason, never as zero.

#### Scenario: Missing cost is unobserved
- **WHEN** a step's result event has no `total_cost_usd`
- **THEN** the run's cost criterion is `unobserved` with reason `result event carried no total_cost_usd`

#### Scenario: Token classes stay separate
- **WHEN** the report sums tokens for a run
- **THEN** input, output, cache-read, cache-creation-5m and cache-creation-1h appear as separate columns and are never added into one total

### Requirement: Stream tallies
From each step's `stream-json` events, the harness SHALL count:
- tool calls by tool name;
- distinct subagents, by `parent_tool_use_id`;
- `system/permission_denied` events and `system/api_retry` events.

It SHALL deduplicate assistant messages by `message.id` before counting.

#### Scenario: Duplicate assistant chunks are counted once
- **WHEN** the stream carries three `assistant` events sharing one `message.id` with one `tool_use` block between them
- **THEN** that tool is counted once

### Requirement: Transcript recompute
The harness SHALL recompute tokens and list-price cost per model from the run's transcript JSONL files, including `subagents/agent-*.jsonl`, deduplicating `message.usage` by `message.id`. This recompute SHALL be the run's scored cost and token figures. One rule covers shell steps, resumed sessions and subagents.

The harness SHALL also compute an envelope figure and report the gap between it and the recompute. The envelope figure is the sum, over resume chains, of each chain's last `total_cost_usd`, because a resumed result already totals the conversation:
- a step that resumes or continues extends the previous step's chain;
- a step with resume `none` starts a new chain;
- shell steps have no envelope and add nothing.

#### Scenario: Gap is recorded, not hidden
- **WHEN** recomputed cost is $3.10 and the envelope reports $3.25
- **THEN** both values are stored, and the gap is reported as $0.15 with the reason "envelope includes calls absent from transcripts"

#### Scenario: Unknown model price is unobserved
- **WHEN** a transcript names a model absent from the price table
- **THEN** recomputed cost for that model is `unobserved` with the model name, and the other models are still priced

#### Scenario: A resume chain counts once in the envelope figure
- **WHEN** a run's three chained steps report envelopes of $1.00, $2.50 and $4.00
- **THEN** the envelope figure for that chain is $4.00

### Requirement: Proof the arm fired
A run SHALL be a harness failure unless its first step's `system/init` meets three conditions:
- it lists every plugin the arm declares;
- every skill it lists is either a built-in skill of the pinned CLI (as recorded by the built-in skill baseline probe) or matches one of the arm's declared skill patterns;
- the arm's bootstrap marker appears within the first five assistant turns.

The bootstrap marker is:
- `superpowers`: the injected bootstrap skill;
- `interlock`: the preflight line;
- `pstack`: a `Read` of its `SKILL.md`;
- other arms: none.

#### Scenario: Plugin failed to load
- **WHEN** an arm declares plugin `superpowers` and `system/init.plugins` omits it or `plugin_errors` names it
- **THEN** the run is recorded as `harness_failure` with reason `arm did not fire: superpowers missing`

#### Scenario: Unexpected skill fails isolation
- **WHEN** `system/init.skills` contains a skill that is neither built in nor declared by the arm
- **THEN** the run is recorded as `harness_failure` and the extra skill names are listed

### Requirement: Workflow evidence
Before cleanup, the driver SHALL check each glob in the arm's declared workflow evidence. A glob is rooted at the work tree, or at the config directory when it starts with `{cfg}/`. The driver SHALL record a `workflow-complete` criterion:
- `pass` when every glob matched at least one path;
- `fail`, listing the unmatched globs, otherwise;
- `n/a` for an arm that declares none.

The criterion SHALL NOT change the run's status. A run that skipped its workflow is still scored on what it produced, and the report shows how often that happened.

#### Scenario: A shortcut run is visible
- **WHEN** a spec-kit run passes every hidden test and no file matches `specs/*/tasks.md`
- **THEN** `workflow-complete` is `fail` and names that glob, and the run stays `ok`

### Requirement: Leakage audit
After each run, the harness SHALL scan every tool call in every transcript. When a tool input names a protected root, the harness SHALL mark the run `contaminated`, list the offending calls, and exclude the run from scored aggregates. This covers `Read`, `Glob` and `Grep` paths and `Bash` command text. The protected roots are:
- the kettle checkout;
- the materialization cache;
- this repository;
- any other run's directory.

The harness SHALL also flag a `git` invocation that names an object id absent from the run's own commit list, recorded before cleanup.

Any other tool input naming an absolute path outside the work directory, the arm's clone, the config directory and standard system locations SHALL be listed as `outside_reads`. Those runs are kept in scoring.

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

### Requirement: Session feedback
The harness SHALL record:
- the final `result` text of the last step;
- every question the arm asked that the gate rule answered;
- the count of gate hits;
- the count of repeats.

#### Scenario: Gate questions are kept verbatim
- **WHEN** the gate rule answered two questions in a run
- **THEN** the run row holds both question texts in order, each with its step index
