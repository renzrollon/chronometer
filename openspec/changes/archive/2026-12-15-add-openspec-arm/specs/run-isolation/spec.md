# Spec Delta

## ADDED Requirements

### Requirement: OpenSpec telemetry is off in every child
The harness SHALL set `OPENSPEC_TELEMETRY=0` in the environment of every child process it starts: `claude` steps, shell steps, an arm's `setup.sh`, probe steps, graders, the judge and the doctor's tool lookups. It SHALL be set last, so that no parent variable, phase or arm changes it. At OpenSpec 2.3.0 this one variable stops both the CLI's telemetry and its update check.

#### Scenario: A parent that enables telemetry is overridden
- **WHEN** the driver runs with `OPENSPEC_TELEMETRY=1` in its own environment
- **THEN** every `claude` step, shell step and `setup.sh` it starts sees `OPENSPEC_TELEMETRY=0`

#### Scenario: Probe children carry the switch
- **WHEN** a probe runs an arm's `setup.sh` and then a `claude` step, with `OPENSPEC_TELEMETRY=1` in its own environment
- **THEN** both processes see `OPENSPEC_TELEMETRY=0`

#### Scenario: Children without a token carry it too
- **WHEN** a grader runs the arm's own test suite, or the doctor asks `openspec` for its version
- **THEN** that process sees `OPENSPEC_TELEMETRY=0` and no authentication variable
