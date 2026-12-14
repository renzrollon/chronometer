# Spec Delta

## MODIFIED Requirements

### Requirement: Run outcomes
Every run the driver starts SHALL end with exactly one status and a reason. The reason's prefix SHALL come from that status's closed list. When more than one status applies, the run SHALL take the first that applies, in this order: `contaminated`, `harness_failure`, `capped`, `stalled`, `ok`. Only `ok` runs are scored.

| Status | Reason prefixes | Scored |
|---|---|---|
| `ok` | none | yes |
| `capped` | `cap` | no |
| `stalled` | `gate`, `repeat`, `discover`, `shell` | no |
| `harness_failure` | `spawn`, `setup`, `subtype`, `pin`, `fired`, `permission` | no |
| `contaminated` | `leakage` | no |

The `harness_failure` prefixes mean:
- `spawn`: `claude` failed to start, or exited before its first stream event or without a `result` event;
- `setup`: the dependency copy failed (`setup: dependency copy failed`, see `run-isolation`), or `setup.sh` or the scaffold commit exited non-zero;
- `subtype`: a result subtype other than `success` and the two cap subtypes (`subtype: <raw value> at step <n>`); or a `success` result that carries `is_error` for any cause other than a usage limit or a context cap, such as a rejected token (401), a 403, a 5xx or no `api_error_status` at all (`subtype: success with is_error at step <n>`, followed by ` (api_error_status <code>)` when the result gives one);
- `pin`: a model or CLI mismatch;
- `fired`: the proof that the arm fired failed;
- `permission`: a step that ran under `bypassPermissions` reported non-zero `permission_denials`.

For every step, the row SHALL record the raw result subtype (or `none`), the exit code, and the permission mode the step ran under.

#### Scenario: Setup failure is a named harness failure
- **WHEN** an arm's `setup.sh` exits with code 1
- **THEN** no step spawns, and the row is `harness_failure` with reason `setup: exit 1`

#### Scenario: Denials under bypass exclude the run
- **WHEN** a step that ran under `bypassPermissions` reports two `permission_denials`
- **THEN** the run is `harness_failure` with reason `permission: 2 denials at step <n>`, and it stays out of scored aggregates

#### Scenario: Unknown subtype is not guessed
- **WHEN** a step's result `subtype` is a value the driver does not know
- **THEN** the run is `harness_failure` with reason `subtype: <raw value> at step <n>`

#### Scenario: An API failure is not scored against the arm
- **WHEN** a step's result is `success` with `is_error`, `api_error_status` 401 and the text "Invalid API key"
- **THEN** the run is `harness_failure` with reason `subtype: success with is_error at step <n> (api_error_status 401)`, and it stays out of scored aggregates

#### Scenario: A failed dependency copy is a setup failure
- **WHEN** a run's dependency copy fails before the arm's scaffold
- **THEN** no step spawns, the row is `harness_failure` with reason `setup: dependency copy failed`, and the run stays out of scored aggregates
