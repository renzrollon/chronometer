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
- distinct subagents, by the `parent_tool_use_id` of a message. A `tool_progress` event carries one as well, the id of its own slow tool call, and SHALL NOT count;
- `system/permission_denied` events and `system/api_retry` events.

It SHALL deduplicate assistant messages by `message.id` before counting.

#### Scenario: Duplicate assistant chunks are counted once
- **WHEN** the stream carries three `assistant` events sharing one `message.id` with one `tool_use` block between them
- **THEN** that tool is counted once

#### Scenario: A slow command is no subagent
- **WHEN** a run makes no `Agent` call, and two of its `Bash` calls run long enough to send `tool_progress` heartbeats
- **THEN** the run records 0 subagents, and the row says how they were counted (`subagentsBasis: messages`)

### Requirement: Transcript recompute
The harness SHALL recompute tokens and list-price cost per model from the run's transcript JSONL files, including `subagents/agent-*.jsonl`, deduplicating `message.usage` by `message.id`. This recompute SHALL be the run's scored cost and token figures. One rule covers shell steps, resumed sessions and subagents.

A model whose list price depends on a request's prompt length SHALL be priced per message. Each deduplicated message is priced at the tier its own prompt length selects. A message's prompt length is its input, cache-read and cache-creation tokens together. The model's token figures stay one total per token class.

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

#### Scenario: A model priced by prompt length is priced per request
- **WHEN** a run's transcripts hold two `claude-haiku-5-5` messages, one whose prompt is 100,000 tokens and one whose prompt is 100,001 tokens
- **THEN** the first is priced at the rates for prompts up to 100,000 tokens, the second at the rates for longer prompts, and the model's cost is the sum of the two

#### Scenario: A long prompt made mostly of cache reads still takes the higher tier
- **WHEN** a `claude-haiku-5-5` message has 2,000 input tokens and 150,000 cache-read tokens
- **THEN** every token class of that message is priced at the rates for prompts over 100,000 tokens

### Requirement: Proof the arm fired
A run SHALL be a harness failure unless its first step's `system/init` meets three conditions:
- it lists every plugin the arm declares;
- every skill it lists is either a built-in skill of the pinned CLI (as recorded by the built-in skill baseline probe) or matches one of the arm's declared skill patterns;
- the arm's bootstrap marker, when the arm declares one, appears within the first five assistant turns.

The bootstrap marker is:
- `pstack`: a `Read` of its `SKILL.md`;
- other arms, `interlock` and `superpowers` included: none.

A marker is matched against assistant turns only. A line that a hook prints, such as Interlock's preflight line, never reaches an assistant turn, so it SHALL NOT be declared as a marker. Superpowers' SessionStart hook hands its bootstrap text to the context and says that the skill is already loaded, so no assistant turn has to call it, and the arm is proved by its plugin.

#### Scenario: Plugin failed to load
- **WHEN** an arm declares plugin `superpowers` and `system/init.plugins` omits it or `plugin_errors` names it
- **THEN** the run is recorded as `harness_failure` with reason `arm did not fire: superpowers missing`

#### Scenario: Unexpected skill fails isolation
- **WHEN** `system/init.skills` contains a skill that is neither built in nor declared by the arm
- **THEN** the run is recorded as `harness_failure` and the extra skill names are listed

#### Scenario: Interlock is proved by its plugin, not by a hook line
- **WHEN** the interlock arm's first step lists plugin `interlock` in `system/init.plugins`, lists only built-in and `interlock:*` skills, and no assistant turn carries the preflight line
- **THEN** the proof that the arm fired passes

### Requirement: Workflow evidence
Before cleanup, the driver SHALL check each glob in the arm's declared workflow evidence, and the arm's task list when it declares one. A glob is rooted at the work tree, or at the config directory when it starts with `{cfg}/`. The driver SHALL record a `workflow-complete` criterion:
- `pass` when every evidence glob matched at least one path and, for an arm with a task list, every task in it is checked;
- `fail` when an evidence glob matched nothing, listing the unmatched globs, or when a task is known to be unfinished, naming the file with its checked and total counts;
- `unobserved`, with the reason, when no failure is known and a task list file cannot be read;
- `n/a` for an arm that declares no evidence.

A work tree path that the scaffold commit already holds SHALL count neither as evidence nor as a task list, because the target's repository or the arm's setup wrote it before the arm's first step.

A task is a Markdown list item, under any list marker and at any indentation, that starts with a checkbox holding at most one marker. Only `x` or `X` SHALL count as checked; an empty box and every other marker SHALL count as unfinished. A link bullet is not a task. These are the rules by which OpenSpec 2.3.0 counts its own tasks. A task list glob that matches no file, or a matching file with no task, SHALL fail.

The criterion SHALL NOT change the run's status. A run that skipped its workflow is still scored on what it produced, and the report shows how often that happened.

#### Scenario: A shortcut run is visible
- **WHEN** a spec-kit run passes every hidden test and no file matches `specs/*/tasks.md`
- **THEN** `workflow-complete` is `fail` and names that glob, and the run stays `ok`

#### Scenario: A change the run started with is not the arm's
- **WHEN** the snapshot holds a fully checked `openspec/changes/archive/2026-01-01-old/tasks.md` and the arm adds no change
- **THEN** `workflow-complete` is `fail` and names the glob
- **AND** when the snapshot's file holds an open task and the arm adds a change with every task checked, `workflow-complete` is `pass` and counts the added change's tasks alone

#### Scenario: An unfinished task list is visible
- **WHEN** an arm's task list file holds 5 checked and 2 unchecked tasks at the end of the run
- **THEN** `workflow-complete` is `fail`, names the file and `5/7`, and the run's status does not change

#### Scenario: An unusual marker is an unfinished task
- **WHEN** the task list file holds six `- [x]` lines and one of `- [~] 2.3 deferred`, `- [] 2.3`, `+ [ ] 2.3` or `1. [ ] 2.3`
- **THEN** `workflow-complete` is `fail` and names `6/7`

#### Scenario: A link bullet is not a task
- **WHEN** the task list file holds six `- [x]` lines and the line `- [A](https://example.com)`
- **THEN** `workflow-complete` is `pass` with 6 of 6 tasks

#### Scenario: A file with no task is not a finished task list
- **WHEN** the arm's task list glob matches a file that holds no task
- **THEN** `workflow-complete` is `fail` and names the file

#### Scenario: A task list that cannot be read is unobserved
- **WHEN** the arm's task list glob matches a file that cannot be read, and no other matching file holds an unfinished task
- **THEN** `workflow-complete` is `unobserved` with the reason

#### Scenario: An arm without a task list is judged on its globs alone
- **WHEN** an Interlock run leaves `openspec/changes/add-sold-out/tasks.md` with unchecked tasks, and the arm declares no task list
- **THEN** `workflow-complete` is `pass`, as before this requirement named task lists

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

### Requirement: Session feedback
The harness SHALL record:
- the final `result` text of the last step;
- every question the arm asked that the gate rule answered;
- the count of gate hits;
- the count of repeats.

#### Scenario: Gate questions are kept verbatim
- **WHEN** the gate rule answered two questions in a run
- **THEN** the run row holds both question texts in order, each with its step index

### Requirement: Price table identity and coverage
The price table SHALL carry an id naming the published list it was read from. A change to any figure SHALL take a new id, and each observed cost SHALL name in its reason the id it was priced under. The table SHALL price the session model of every shipped phase, and the model each of the aliases `haiku`, `sonnet` and `opus` names in the model reference bundled with the pinned CLI. A model outside the table stays `unobserved`, with its name.

#### Scenario: The pinned models are priced
- **WHEN** the shipped phases pin `claude-opus-5-5` on Claude Code 2.1.337 or `claude-opus-5-6` on 2.1.354, and the interlock arm at v1.28.0 asks for its lanes by the names `haiku`, `sonnet` and `opus`
- **THEN** the table prices `claude-opus-5-5`, `claude-opus-5-6`, `claude-sonnet-5-5`, `claude-sonnet-5-6` and `claude-haiku-5-5`

#### Scenario: A cache read is priced at the model's own multiplier
- **WHEN** a `claude-sonnet-5-5` message reads 1,000,000 tokens from the cache
- **THEN** the read costs 0.05 times that model's input rate, which is $0.10

#### Scenario: The cost reason names the table
- **WHEN** a run's cost is observed under the table revised in this change
- **THEN** its reason names the id `anthropic-list-2026-12-22`
