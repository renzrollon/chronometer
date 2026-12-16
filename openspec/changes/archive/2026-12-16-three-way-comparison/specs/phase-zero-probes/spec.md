# Spec Delta

## MODIFIED Requirements

### Requirement: Five probes
The harness SHALL provide five probes. Each runs in the same isolation as a matrix run, in a scratch work directory created from the baseline snapshot, never from this repository or a kettle checkout. Two of the five, `plugin-slash` and `interlock-chain`, are also readiness probes: their verdicts record a pass or a fail.

| Probe | Question |
|---|---|
| `exit-plan-mode` | What does `ExitPlanMode` do under `-p` with no permission-prompt tool: a denial in `permission_denials`, or a continued session? Where under the config directory is the plan file written? |
| `plugin-slash` | Does a `/<plugin>:<skill>` at the start of a `-p` prompt expand for a `--plugin-dir` plugin on the pinned CLI? |
| `superpowers-bootstrap` | Does the superpowers SessionStart bootstrap appear in the stream when loaded with `--plugin-dir`? |
| `speckit-mktemp` | Does spec-kit's `setup-plan.sh` succeed under the run's permission mode? |
| `interlock-chain` | Do the `interlock` arm's own steps reach an implemented change from a scratch clone: `/interlock:spec`, the resume that resolves `needs_human` rows, then `interlock-run <change> --host claude`? |

#### Scenario: Probe records a verdict with evidence
- **WHEN** a probe finishes
- **THEN** it writes `probes/<probe>/<stamp>/verdict.json` with `answer`, `evidence` (event types and excerpts from the stream) and the full stream, and exits 0 even when the answer is "no"

#### Scenario: Probe refuses to run inside this repository
- **WHEN** a probe's scratch root resolves inside this repository or the kettle checkout
- **THEN** it exits non-zero before spawning `claude`

### Requirement: Probes gate the first phase
The driver SHALL refuse to start phase `phase-0` unless each of the five probes, and `builtin-skills`, has a verdict file. It SHALL print each verdict's answer before the first run. A readiness probe that is not one of the five is not part of this gate. Every readiness probe gates through the arms that declare it. The refusal SHALL print a command that works: `node bin/probe.mjs <probe>` for a probe that `all` runs, and `node bin/probe.mjs <probe> --phase phase-0` for a readiness probe. `interlock-chain` is refused without caps, so while a cap of `phase-0` is unset the refusal for it SHALL also say to set the caps of the phase first.

#### Scenario: Missing probe verdict
- **WHEN** `probes/plugin-slash/` holds no verdict
- **THEN** the driver refuses phase-0 and names the probe and `node bin/probe.mjs plugin-slash --phase phase-0`

#### Scenario: The command for the chain says what it needs
- **WHEN** the doctor is given `phase-0` with its caps unset and `probes/interlock-chain/` holds no verdict
- **THEN** its probe row names `interlock-chain`, `node bin/probe.mjs interlock-chain --phase phase-0`, and the unset caps that must be set first

#### Scenario: Readiness probes are not required by phase-0
- **WHEN** `phase-0` lists no arm that declares a probe, the five probes and `builtin-skills` have verdicts, and `probes/project-skill/` is empty
- **THEN** the driver does not refuse `phase-0`

### Requirement: Readiness probes are run by name
`node bin/probe.mjs all` SHALL run every probe that is not a readiness probe: `exit-plan-mode`, `superpowers-bootstrap`, `speckit-mktemp` and `builtin-skills`. It SHALL then print the four readiness probes it did not run, `plugin-slash`, `interlock-chain`, `project-skill` and `openspec-chain`, with the command that runs one for a phase. The probe command's `--phase` SHALL accept what the driver accepts: a phase id or a path to a phase file, with the same key aliases. The command SHALL use the same harness root as the driver for the phase, the arm and the verdict.

#### Scenario: Another harness root
- **WHEN** `CHRONOMETER_ROOT` names another root and `node bin/probe.mjs project-skill --phase openspec-smoke` runs
- **THEN** the probe reads that root's phase file and writes its verdict under that root's `probes/`, where a driver with the same root finds it

#### Scenario: Another harness root does not open this repository
- **WHEN** `CHRONOMETER_ROOT` names another root and the probe's scratch root resolves inside this repository
- **THEN** the probe exits non-zero before spawning `claude`, and creates nothing inside this repository

#### Scenario: A phase file outside the phases folder
- **WHEN** `node bin/probe.mjs openspec-chain --phase /srv/phases/mine.json` runs and that file sets its turn cap as `stepTurns`
- **THEN** the probe reads that file, and the chain runs under that turn cap

#### Scenario: All leaves the readiness verdicts alone
- **WHEN** `probes/openspec-chain/` and `probes/interlock-chain/` each hold a passing verdict and `node bin/probe.mjs all --max-budget-usd 2 --max-turns 10` runs
- **THEN** no new verdict is written for any of the four readiness probes, and the output names each with `node bin/probe.mjs <probe> --phase <phase>`

## ADDED Requirements

### Requirement: Plugin slash probe records a pass
The `plugin-slash` verdict SHALL hold `pass`: `true` when the marker skill's reply came back, `false` when the call was observed and it did not. When the call ended in a cap, a usage limit, an API error or no result, the answer SHALL begin `unobserved`, the verdict SHALL hold no `pass`, and the probe SHALL exit non-zero. The verdict records the CLI it ran on, as every verdict does. It records no recipe and no limits, because it runs no arm.

#### Scenario: The slash expands
- **WHEN** the call ends in success and its reply holds the marker
- **THEN** the answer begins `yes` and `pass` is `true`

#### Scenario: The slash does not expand
- **WHEN** the call ends in success without the marker
- **THEN** the answer begins `no`, `pass` is `false`, and the probe exits 0

#### Scenario: A call that was not observed records no pass
- **WHEN** the call ends without a result event
- **THEN** the answer begins `unobserved`, the verdict holds no `pass`, and the probe exits non-zero

#### Scenario: A recipe change does not stale the slash verdict
- **WHEN** `arms/interlock/arm.json` changes after `plugin-slash` and `interlock-chain` both passed
- **THEN** the driver refuses a phase that lists `interlock` on account of `interlock-chain` alone

### Requirement: Interlock chain probe
The `interlock-chain` probe SHALL run the `interlock` arm's `setup.sh` and then the arm's declared steps on T1's brief and contract, as the driver runs them. The clone is loaded as a plugin, with its `cli/` first on `PATH`. A `claude` step follows the driver's continuation rules, and a shell step its exit, wall-clock and budget rules. The fired check follows the first stage. `pass` SHALL be `true` only when every stage was done and the arm's `workflow-complete` criterion passes.

#### Scenario: Stages are the arm's steps
- **WHEN** the probe reads the arm's three declared steps
- **THEN** it records one stage per step, named by the stage name the step declares: `spec`, `resolve`, `ship`

#### Scenario: The chain reaches an implemented change
- **WHEN** the three stages each end without a stall and every task of the change's `tasks.md` is checked
- **THEN** the answer begins `yes`, every stage is recorded as done, and `pass` is `true`
- **AND** the verdict records the change's name, its tasks checked and in total, and the arm's recipe hash

#### Scenario: A chain that leaves tasks unchecked fails
- **WHEN** the three stages each end without a stall and 2 of the change's 7 tasks are unchecked
- **THEN** the answer begins `no` and names `5/7`, and `pass` is `false`

#### Scenario: The chain stops when the spec leaves no change
- **WHEN** the `spec` stage leaves no new directory under `openspec/changes/`
- **THEN** the answer begins `no` and names `ship` as the stage that could not start and why, `pass` is `false`, and the probe exits 0

#### Scenario: A shell stage that exits non-zero fails the chain
- **WHEN** `interlock-run` exits with code 2
- **THEN** the answer begins `no` and names `ship` and the exit code, and `pass` is `false`

#### Scenario: A shell stage stopped at its budget fails the chain
- **WHEN** the transcripts of the `ship` stage reach the step budget
- **THEN** the probe kills `interlock-run` and its children, the answer begins `no` and names `ship` and the cap, and `pass` is `false`

#### Scenario: A usage limit is not a failing chain
- **WHEN** a usage limit ends a `claude` stage, or the transcripts of the `ship` stage end with the CLI's usage-limit message
- **THEN** the answer begins `unobserved` and names that stage, the verdict holds no `pass`, and the probe exits non-zero

#### Scenario: A plugin that did not load fails the chain
- **WHEN** the first stage's `system/init` does not list the plugin `interlock`
- **THEN** the answer begins `no` and names the plugin, the later stages are recorded as not run, and `pass` is `false`

#### Scenario: The clone's binaries answer
- **WHEN** the probe's own `PATH` also holds an `interlock-run` of another release
- **THEN** the `ship` stage runs the clone's `cli/interlock-run`

#### Scenario: A failed setup is unobserved
- **WHEN** the arm's `setup.sh` exits non-zero because the pinned `openspec` is not on `PATH`
- **THEN** the answer begins `unobserved` and quotes the setup's message, the verdict holds no `pass`, no step is spawned, and the probe exits non-zero

#### Scenario: The probe runs the arm's own steps
- **WHEN** the arm's `arm.json` changes a step's prompt
- **THEN** the probe sends the changed prompt, and the recipe hash in its verdict changes with it

### Requirement: The Interlock chain is capped and recorded like a run
The `interlock-chain` probe SHALL take its step budget, turn and wall-clock caps from the phase named by `--phase`. A cap flag replaces that one cap. It SHALL refuse to start, before any spawn and without writing a verdict, when neither sets a cap, or when the built-in skill baseline is missing or was recorded on another CLI. Its verdict SHALL record the phase id, the model, the three caps as they applied, the gate limit and the arm's recipe hash.

#### Scenario: The chain runs under the phase's caps
- **WHEN** `node bin/probe.mjs interlock-chain --phase three-way-smoke` starts
- **THEN** each `claude` call carries that phase's step budget and turn cap, the shell stage is stopped at that step budget and wall clock, and the verdict records the phase id, the three caps and the gate limit

#### Scenario: A chain without caps is refused
- **WHEN** `node bin/probe.mjs interlock-chain --phase three-way` runs while that phase's caps are null, with no cap flag
- **THEN** it exits non-zero before any spawn, names the missing caps and `--phase`, and writes no verdict, so an earlier passing verdict stays the newest

#### Scenario: A chain without the built-in skill baseline is refused
- **WHEN** `probes/builtin-skills.json` does not exist
- **THEN** the probe exits non-zero before any spawn, names the `builtin-skills` probe, and writes no verdict

#### Scenario: A verdict under looser limits refuses the phase
- **WHEN** the newest `interlock-chain` verdict ran with a step budget of 40 USD and the phase's is 10
- **THEN** the driver refuses the phase and names the limit and both values

### Requirement: Every failing declared probe is named
When more than one probe that a phase's arms declare is not passing, the driver's refusal and the doctor's probe row SHALL name every one of them, each with its arm, what is wrong and the command to run. Neither SHALL stop at the first.

#### Scenario: Four probes without a verdict
- **WHEN** the phase `three-way-smoke` lists `openspec` and `interlock`, and `probes/` holds no verdict for `project-skill`, `openspec-chain`, `plugin-slash` or `interlock-chain`
- **THEN** the driver's refusal names all four, each with its arm and its `node bin/probe.mjs <probe> --phase three-way-smoke` command, and no run starts

#### Scenario: The doctor names the same probes
- **WHEN** the doctor is given that phase in that state
- **THEN** its probe row fails and names the same four probes, and the only `claude` calls the doctor makes are `--version`

#### Scenario: A passing probe is not listed
- **WHEN** `project-skill` holds a passing verdict for the phase and the other three hold none
- **THEN** the refusal names the three and not `project-skill`
