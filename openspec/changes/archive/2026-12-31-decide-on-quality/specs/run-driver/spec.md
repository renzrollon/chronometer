# Spec Delta

## ADDED Requirements

### Requirement: An API error that says nothing about the arm stops the phase
A step that one of these errors ended SHALL stop the phase as a usage limit does: the cell gets no ledger row, the run is recorded as abandoned with its spend, its work, clone and config directories are removed, and the next start makes the cell again. The errors are, on a `claude` step's result that carries `is_error`:
- a refused token: `api_error_status` 401, or a message that begins with the CLI's own wording for a revoked or expired login, with status 403 or none;
- a server error: `api_error_status` 500 or above, 529 included, except a timeout (504, 524, or a 500 whose message names one);
- no connection: no `api_error_status`, and a message that begins with the CLI's own wording for a connection to the API that was never made.

Where there is no `api_error_status`, a status that the CLI's message names at its start SHALL count as one. A status SHALL decide over any wording, and a wording SHALL be read from the start of the message.

Each of these would end every later run of the phase the same way, and a row is permanent. None of them can be caused by what a run sends: an error that one run can cause would stop the phase at every start, because its cell is made again. So any other 403, a timeout of an answer, and a connection that was lost after the request was sent SHALL NOT stop the phase, and neither SHALL a 400, a context limit, a refusal, an error the driver does not know, a network error of a command the arm ran or the arm's own prose. They SHALL end the run as "Run outcomes" says.

After a usage limit, a server error or no connection the driver SHALL exit 75, because waiting is the cure. After a refused token it SHALL exit 1 and say that the API refused the token, naming the phase's authentication variable, that no row was written, and that a new token and the same command go on. In each case it SHALL name the task, the arm, the repetition and the step, with the CLI's message.

#### Scenario: The token is refused in the second cell
- **WHEN** the first cell of a phase has its row and a step of the second ends with `success`, `is_error` and `api_error_status` 401
- **THEN** the driver exits 1 and names the authentication variable, the first row stays, the second cell has none, and the next start makes the second cell and not the first

#### Scenario: The API is overloaded
- **WHEN** a step's result is `success` with `is_error` and `api_error_status` 529
- **THEN** the driver exits 75 with no ledger row for the cell, and the next start makes it

#### Scenario: The API cannot be reached
- **WHEN** a step's result is `success` with `is_error`, no `api_error_status` and the text "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"
- **THEN** the driver exits 75 with no ledger row for the cell

#### Scenario: A 403 that a run can cause
- **WHEN** a step's result is `success` with `is_error`, `api_error_status` 403 and the text "API Error: Request blocked before it reached Anthropic's API (HTTP 403)", or one that names no revoked token
- **THEN** the run is `harness_failure`, its row is written, and the driver goes on to the next cell

#### Scenario: An answer that takes too long
- **WHEN** a step's result is `success` with `is_error` and `api_error_status` 504, or with none and the text "Request timed out. If the API is slow to answer, …"
- **THEN** the run is `harness_failure`, its row is written, and the driver goes on to the next cell

#### Scenario: The same words from the arm
- **WHEN** a step's result carries no `is_error` and its text quotes that message, or it carries `is_error` with no `api_error_status` and a text in which the message does not come first
- **THEN** the phase does not stop

### Requirement: A setup that fails stops the phase
When an arm's `setup.sh` cannot start, exits non-zero or runs into the wall-clock limit, the driver SHALL stop the phase without a row for the run, as at a usage limit, and exit 75. It SHALL name the task, the arm, the repetition, how the setup ended and where its output is, and say that nothing was spent. A setup fetches from the network, no step has started, and a row would be permanent. Every other failure before the first step (the work directory, the dependency copy, the scaffold commit) SHALL keep its `harness_failure` row.

#### Scenario: The clone of a setup fails
- **WHEN** the setup of the second cell exits 1 because it cannot reach GitHub
- **THEN** the driver exits 75, the first row stays, the second cell has no row and no step of it was started, and the next start makes it

### Requirement: Two harness failures in a row stop the driver
When two runs in a row, in one start of the driver, end as `harness_failure` and cells are still open, the driver SHALL start no further run, say so with the reason of the last one and the number of open cells, and exit 1. Both runs SHALL keep their rows. The next start SHALL go on with the first open cell.

#### Scenario: A cause that no known error explains
- **WHEN** a network that resets every connection ends the first two runs of a phase of three cells as `harness_failure`
- **THEN** the driver exits 1 with two rows written, and the next start makes the third cell only

#### Scenario: A run between two failures
- **WHEN** the first and the third run of a phase end as `harness_failure` and the second is `ok`
- **THEN** the driver goes on to the fourth

## MODIFIED Requirements

### Requirement: Shell steps are capped by their transcripts
A `shell` step SHALL receive the run's clean environment and config directory. While it runs, the driver SHALL recompute, at least every 15 seconds, the cost of the transcripts written to the config directory since the step began, charging unpriced models at the price table's highest rates. When that cost reaches the per-step budget, the driver SHALL kill the step's process group and end the run `capped`. The turn cap SHALL NOT apply to a shell step; its turn criterion is `n/a` with that reason. A non-zero exit SHALL end the run `stalled` with reason `shell: exit <code> at step <n>`, except when a transcript the step wrote or extended (modified at or after the step began) ends with the CLI's own message for a usage limit or for an error of "An API error that says nothing about the arm stops the phase": an assistant message with model `<synthetic>` whose text is the usage, spend or rate-limit wording, or that is a refused token, a server error or no connection by the rule of that requirement. The driver then stops the phase as for the same error in a `claude` step: exit code 75, or 1 for a refused token, no ledger row, and the cell runs again on resume. A usage limit in any of these transcripts goes before the other errors. Such a message that a later assistant message follows, or one that the model itself wrote, does not stop the phase.

#### Scenario: interlock-run is stopped at the step budget
- **WHEN** the interlock arm's shell step has spent the per-step budget, according to its transcripts
- **THEN** the driver kills `interlock-run` and its children, and the run is `capped` with reason `cap: shell budget at step <n>`

#### Scenario: Shell failure is named
- **WHEN** a shell step exits with code 2
- **THEN** the run is `stalled` with reason `shell: exit 2 at step <n>`, and the graders run on the tree

#### Scenario: A usage limit inside a shell step stops the phase
- **WHEN** `interlock-run` exits non-zero and the last assistant message of a session it drove is the CLI's `<synthetic>` "Claude AI usage limit reached" message
- **THEN** the driver exits 75 with no ledger row for the cell, removes the run's work, clone and config directories, and a resumed phase runs the cell again

#### Scenario: No connection inside a shell step stops the phase
- **WHEN** `interlock-run` exits non-zero and the last assistant message of a session it drove is the CLI's `<synthetic>` "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"
- **THEN** the driver exits 75 with no ledger row for the cell, and a resumed phase runs the cell again

#### Scenario: A refused token inside a shell step
- **WHEN** `interlock-run` exits non-zero and that last message is "Failed to authenticate. API Error: 401 OAuth access token has expired"
- **THEN** the driver exits 1 with no ledger row for the cell, and says to set a new token

#### Scenario: An error the session went past
- **WHEN** `interlock-run` exits with code 3, and in the one session it drove such a `<synthetic>` message is followed by a message of the model
- **THEN** the run is `stalled` with reason `shell: exit 3 at step <n>`

### Requirement: Run outcomes
Every run the driver starts and does not abandon SHALL end with exactly one status and a reason. The reason's prefix SHALL come from that status's closed list. When more than one status applies, the run SHALL take the first that applies, in this order: `contaminated`, `harness_failure`, `capped`, `stalled`, `ok`. Only `ok` runs are scored.

| Status | Reason prefixes | Scored |
|---|---|---|
| `ok` | none | yes |
| `capped` | `cap` | no |
| `stalled` | `gate`, `repeat`, `discover`, `shell` | no |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission` | no |
| `contaminated` | `leakage` | no |

The `harness_failure` prefixes mean:
- `spawn`: `claude` failed to start, or exited before its first stream event or without a `result` event;
- `setup`: the dependency copy failed (`setup: dependency copy failed`, see `run-isolation`), or the work directory or the scaffold commit could not be made. A `setup.sh` that fails leaves no row ("A setup that fails stops the phase"); rows written before that rule hold `setup: exit <code>`;
- `subtype`: a result subtype other than `success` and the two cap subtypes (`subtype: <raw value> at step <n>`); or a `success` result that carries `is_error` for any cause other than a usage limit, a context cap and the errors of "An API error that says nothing about the arm stops the phase", such as a 400, a 403, a timeout, or an unknown message with no `api_error_status` (`subtype: success with is_error at step <n>`, followed by ` (api_error_status <code>)` when the result gives one);
- `pin`: a model or CLI mismatch;
- `fired`: the proof that the arm fired failed;
- `permission`: a step that ran under `bypassPermissions` reported non-zero `permission_denials`, not counting a denial that the step's stream attributes to Claude Code's own safety check (a `system` event of subtype `permission_denied` with `decision_reason_type` `safetyCheck` and the same tool call id). That check is part of the tool, refuses the same command in every arm, and leaves the arm to carry on; such a denial is still counted in the step's `permission_denials` and in the report's total.

For every step, the row SHALL record the raw result subtype (or `none`), the exit code, and the permission mode the step ran under.

#### Scenario: Setup failure is a named harness failure
- **WHEN** the scaffold commit of a run fails
- **THEN** no step spawns, and the row is `harness_failure` with a reason that begins with `setup:`

#### Scenario: Denials under bypass exclude the run
- **WHEN** a step that ran under `bypassPermissions` reports two `permission_denials`
- **THEN** the run is `harness_failure` with reason `permission: 2 denials at step <n>`, and it stays out of scored aggregates

#### Scenario: A safety-check denial does not exclude the run
- **WHEN** a step that ran under `bypassPermissions` reports one `permission_denials` entry, and its stream holds a `permission_denied` event for that tool call with `decision_reason_type` `safetyCheck`
- **THEN** the denial does not make the run `harness_failure`, and the step still records one permission denial
- **AND** a denial with no such event, or one for another reason, still makes the run `harness_failure` with reason `permission: <n> denials at step <n>`, `<n>` counting only those

#### Scenario: Unknown subtype is not guessed
- **WHEN** a step's result `subtype` is a value the driver does not know
- **THEN** the run is `harness_failure` with reason `subtype: <raw value> at step <n>`

#### Scenario: An API failure is not scored against the arm
- **WHEN** a step's result is `success` with `is_error`, `api_error_status` 400 and a text that names no context limit
- **THEN** the run is `harness_failure` with reason `subtype: success with is_error at step <n> (api_error_status 400)`, and it stays out of scored aggregates

#### Scenario: A failed dependency copy is a setup failure
- **WHEN** a run's dependency copy fails before the arm's scaffold
- **THEN** no step spawns, the row is `harness_failure` with reason `setup: dependency copy failed`, and the run stays out of scored aggregates

### Requirement: Abandoned runs
A run that was started and got no ledger row is abandoned: an interrupt, a usage limit, another API error that stops the phase, or a crash cut it short. The driver SHALL write `started.json` into every run directory before the arm starts, with the phase, task, arm, repetition and start time. When the driver stops a run itself, it SHALL write `abandoned.json` there with the reason and the run's spend, read from the transcripts before the config directory is removed.

A run directory that no row names SHALL count as an abandoned run of the phase that its `started.json` names. One without that file SHALL count for the phase whose rows carry its stamp. When no spend was recorded, the envelope cost of the steps that ended SHALL stand in as a lower bound, each session counted once. The ledger SHALL hold nothing of an abandoned run, and its cell SHALL still run again.

#### Scenario: A usage limit stops a run
- **WHEN** a usage limit stops the phase in the third step of a run
- **THEN** the run directory holds `abandoned.json` with the reason and the spend, the ledger has no row for the cell, and the next start of the phase says that one abandoned run is included in the spend

#### Scenario: A run directory of an older driver
- **WHEN** a run directory has no `started.json`, two ended steps of one session that report $1.91 and then $3.50, and a stamp that rows of the phase carry
- **THEN** it is an abandoned run of that phase with a spend of at least $3.50
