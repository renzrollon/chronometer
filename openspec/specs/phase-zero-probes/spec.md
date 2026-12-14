# phase-zero-probes Specification

## Purpose
Answers, with one cheap headless run each, the open questions the arm recipes depend on, before any matrix cell spends money on an assumption.

## Requirements

### Requirement: Five probes
The harness SHALL provide five probes. Each runs in the same isolation as a matrix run, in a scratch work directory created from the baseline snapshot, never from this repository or a kettle checkout.

| Probe | Question |
|---|---|
| `exit-plan-mode` | What does `ExitPlanMode` do under `-p` with no permission-prompt tool: a denial in `permission_denials`, or a continued session? Where under the config directory is the plan file written? |
| `plugin-slash` | Does a `/<plugin>:<skill>` at the start of a `-p` prompt expand for a `--plugin-dir` plugin on the pinned CLI? |
| `superpowers-bootstrap` | Does the superpowers SessionStart bootstrap appear in the stream when loaded with `--plugin-dir`? |
| `speckit-mktemp` | Does spec-kit's `setup-plan.sh` succeed under the run's permission mode? |
| `interlock-chain` | Does `/interlock:spec` → `interlock ready` → `interlock-run <change> --host claude` complete from a scratch clone? |

#### Scenario: Probe records a verdict with evidence
- **WHEN** a probe finishes
- **THEN** it writes `probes/<probe>/<stamp>/verdict.json` with `answer`, `evidence` (event types and excerpts from the stream) and the full stream, and exits 0 even when the answer is "no"

#### Scenario: Probe refuses to run inside this repository
- **WHEN** a probe's scratch root resolves inside this repository or the kettle checkout
- **THEN** it exits non-zero before spawning `claude`

### Requirement: Built-in skill baseline
The harness SHALL provide a `builtin-skills` probe. It runs one no-plugin `-p` call on the pinned CLI and writes the `system/init.skills` list to `probes/builtin-skills.json`, together with the CLI version it observed. Process capture SHALL read this file to tell built-in skills from leaked ones.

#### Scenario: Baseline is tied to the CLI pin
- **WHEN** `probes/builtin-skills.json` records a CLI version different from the phase's pin
- **THEN** the driver refuses the phase and asks for the probe to be rerun

### Requirement: Probes gate the first phase
The driver SHALL refuse to start phase `phase-0` unless each of the five probes, and `builtin-skills`, has a verdict file. It SHALL print each verdict's answer before the first run. The readiness probes are not part of this gate: they gate through the arms that declare them.

#### Scenario: Missing probe verdict
- **WHEN** `probes/plugin-slash/` holds no verdict
- **THEN** the driver refuses phase-0 and names the probe

#### Scenario: Readiness probes are not required by phase-0
- **WHEN** `phase-0` lists no arm that declares a probe, the five probes and `builtin-skills` have verdicts, and `probes/project-skill/` is empty
- **THEN** the driver does not refuse `phase-0`

### Requirement: Project skill probe
The harness SHALL provide a `project-skill` probe, run and recorded as the five probes are. It writes three marker skills into its scratch work tree and calls each with a leading `/` at the start of a `-p` prompt:
- the plain form: a folder under `.claude/skills/`, called in a new session;
- the linked form: a folder under `.agents/skills/` linked from `.claude/skills/`, called in a new session;
- the resumed form: a folder under `.claude/skills/`, called in the session of the plain call, resumed by its session id as the driver resumes a step.

Its verdict SHALL record each form as expanded, not expanded or unobserved. A form is unobserved when its call ended in a cap, a usage limit, an API error or no result, and not merely because a tool call was denied. When every form was observed, the verdict SHALL hold `pass`: `true` only when all three expanded, `false` otherwise. When any form is unobserved, the verdict SHALL hold no `pass`.

#### Scenario: Every form expands
- **WHEN** each of the three calls ends in success and its reply holds that skill's marker
- **THEN** the answer begins `yes`, the verdict records the three forms as expanded, and `pass` is `true`

#### Scenario: Only the linked form does not expand
- **WHEN** the plain and the resumed skill's markers come back and the linked skill's call ends in success without its marker
- **THEN** the answer begins `no` and names the linked form only, `pass` is `false`, and the probe exits 0

#### Scenario: A slash prompt on a resumed session does not expand
- **WHEN** the plain and the linked skill's markers come back and the resumed call ends in success without its marker
- **THEN** the answer begins `no` and names the resumed form only, and `pass` is `false`

#### Scenario: One call that was not observed records no pass
- **WHEN** the plain call returns its marker and the linked call ends without a result event
- **THEN** the answer begins `unobserved` and names the linked form, the plain form is still recorded as expanded, the verdict holds no `pass`, and the probe exits non-zero

#### Scenario: The resumed form uses the driver's resume
- **WHEN** the plain call's result carries a session id
- **THEN** the resumed form's call carries `--resume` with that id

### Requirement: OpenSpec chain probe
The harness SHALL provide an `openspec-chain` probe, run and recorded as the five probes are. It runs the `openspec` arm's `setup.sh` and then the arm's declared steps on T1's brief and contract, under the driver's continuation rules and gate limit. After the first stage it applies the driver's fired check.

Its verdict SHALL name each stage with its outcome, the first stage that stopped, what is on disk at the end, and the arm's recipe hash. `pass` SHALL be `true` only when every stage was done and the arm's `workflow-complete` criterion passes, which for this arm means that every task of the change is checked. A stage SHALL be judged by its last call, and the first stage that stopped decides the verdict:
- `unobserved`, with no `pass`, when that call met a usage limit or an API error, ended by itself without a result or with a result subtype the driver does not know, or was killed at the wall clock before its first stream event;
- `no` when that call ended with a denied tool call, because every run of the arm would end the same way;
- `no` when that call had sent events and a budget, turn, wall-clock or context cap ended it, because the verdict is about the phase's limits.

#### Scenario: Stages are the arm's steps
- **WHEN** the probe reads the arm's three declared steps
- **THEN** it records one stage per step, named by the skill the step's prompt calls: `/openspec-explore`, `/openspec-propose`, `/openspec-apply-change`

#### Scenario: The chain reaches an implemented change
- **WHEN** the three stages each end without a stall and every task of the change's `tasks.md` is checked
- **THEN** the answer begins `yes`, every stage is recorded as done, and `pass` is `true`
- **AND** the verdict records the change's name, its tasks checked and in total, and the arm's recipe hash

#### Scenario: A chain that leaves tasks unchecked fails
- **WHEN** the three stages each end without a stall and 2 of the change's 7 tasks are unchecked
- **THEN** the answer begins `no` and names `5/7`, and `pass` is `false`

#### Scenario: The chain stops at a stage
- **WHEN** the `/openspec-propose` stage leaves no new directory under `openspec/changes/`
- **THEN** the answer begins `no` and names `/openspec-apply-change` as the stage that could not start and why, `pass` is `false`, and the probe exits 0

#### Scenario: A paused apply is resumed as the driver would
- **WHEN** the apply stage's first reply reports `4/7 tasks complete` and its second reports `7/7 tasks complete`
- **THEN** the probe resumed the apply session once with the arm's continue prompt, and the apply stage is recorded as done after one repeat

#### Scenario: A question with no work is answered as the driver would
- **WHEN** the explore stage's first reply changes nothing and ends with a question, and its second reply does not
- **THEN** the probe resumed the explore session once with the driver's shared answer, and the stage is recorded as done

#### Scenario: A stage that keeps asking stalls the chain
- **WHEN** every reply of the explore stage changes nothing and ends with a question
- **THEN** the stage is recorded as stalled with the driver's `gate:` reason after the phase's gate limit, the later stages are recorded as not run, and `pass` is `false`

#### Scenario: A capped stage fails the chain
- **WHEN** the `/openspec-apply-change` stage ends at its turn cap
- **THEN** the answer begins `no` and names that stage and the cap, and `pass` is `false`

#### Scenario: A skill outside the arm fails the chain
- **WHEN** the first stage's `system/init` lists a skill that is neither in the built-in baseline nor matched by the arm's expected skills
- **THEN** the answer begins `no` and names that skill, the later stages are recorded as not run, and `pass` is `false`

#### Scenario: A usage limit is not a failing chain
- **WHEN** a usage limit ends the `/openspec-apply-change` stage
- **THEN** the answer begins `unobserved` and names that stage, the verdict holds no `pass`, and the probe exits non-zero

#### Scenario: A call that never spoke is unobserved
- **WHEN** the explore stage's first call, or a resume of the apply stage, is killed at the wall-clock cap before that call sent a stream event
- **THEN** the answer begins `unobserved` and names that stage, the verdict holds no `pass`, and the probe exits non-zero

#### Scenario: A denied tool call fails the chain
- **WHEN** the `/openspec-propose` stage ends in success with one permission denial
- **THEN** the answer begins `no` and names that stage and the denial, the later stage is recorded as not run, and `pass` is `false`

#### Scenario: The probe runs the arm's own steps
- **WHEN** the arm's `arm.json` changes a step's prompt
- **THEN** the probe sends the changed prompt, and the recipe hash in its verdict changes with it

#### Scenario: A failed setup is unobserved
- **WHEN** the arm's `setup.sh` exits non-zero because the pinned `openspec` is not on `PATH`
- **THEN** the answer begins `unobserved` and quotes the setup's message, the verdict holds no `pass`, no `claude` step is spawned, and the probe exits non-zero

#### Scenario: A fact that cannot be read is recorded as unobserved
- **WHEN** every stage is done and the change's `tasks.md` cannot be read
- **THEN** the task counts are recorded as `unobserved` with the reason, not as zero, and the verdict holds no `pass`

### Requirement: The chain probe is capped like a run
The `openspec-chain` probe SHALL take its step budget, turn and wall-clock caps from the phase named by `--phase`. A cap flag replaces that one cap. Its verdict SHALL record the phase id, the model, the three caps as they applied and the gate limit. The probe SHALL refuse to start, before any spawn and without writing a verdict, when neither sets a cap, or when the built-in skill baseline is missing or was recorded on another CLI.

#### Scenario: The chain runs under the phase's caps
- **WHEN** `node bin/probe.mjs openspec-chain --phase openspec-smoke` starts
- **THEN** each `claude` call carries that phase's step budget and turn cap, and the verdict records the phase id, both of those, the phase's wall-clock cap and its gate limit

#### Scenario: A chain without caps is refused
- **WHEN** `node bin/probe.mjs openspec-chain` runs on `phase-0`, whose caps are null, with no cap flag
- **THEN** it exits non-zero before any spawn, names the missing caps and `--phase`, and writes no verdict, so an earlier passing verdict stays the newest

#### Scenario: A chain without the built-in skill baseline is refused
- **WHEN** `probes/builtin-skills.json` does not exist
- **THEN** the probe exits non-zero before any spawn, names the `builtin-skills` probe, and writes no verdict

### Requirement: Readiness probes are run by name
`node bin/probe.mjs all` SHALL run the five probes and `builtin-skills`, and no readiness probe. It SHALL then print the readiness probes it did not run, with the command that runs one for a phase. The probe command's `--phase` SHALL accept what the driver accepts: a phase id or a path to a phase file, with the same key aliases. The command SHALL use the same harness root as the driver for the phase, the arm and the verdict.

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
- **WHEN** `probes/openspec-chain/` holds a passing verdict and `node bin/probe.mjs all --max-budget-usd 2 --max-turns 10` runs
- **THEN** no new verdict is written for `openspec-chain` or `project-skill`, and the output names both with `node bin/probe.mjs <probe> --phase <phase>`

### Requirement: Declared probes gate every phase that lists the arm
For every arm a phase lists and every probe that arm declares, the driver SHALL refuse to start the phase unless the probe's newest verdict was recorded on the phase's CLI pin, holds `pass: true`, and, where it records a recipe hash, that hash is the arm's current one. Where the verdict records limits, its model SHALL be the phase's and none of its limits SHALL be above the phase's. The refusal SHALL name the arm, the probe, what is wrong and the command to run. That command names the refused phase by its id, or by the file's path when the file is not `phases/<id>.json`. The doctor SHALL report the same refusal as a failed probe row, and SHALL make no model call to do so.

#### Scenario: No verdict refuses the phase
- **WHEN** the phase `openspec-smoke` lists `openspec` and `probes/project-skill/` holds no verdict
- **THEN** the driver refuses the phase before any run, names `openspec`, `project-skill` and `node bin/probe.mjs project-skill --phase openspec-smoke`, and writes no ledger row

#### Scenario: The command names a phase file by its path
- **WHEN** the driver refuses a phase that was given as `/srv/phases/mine.json`
- **THEN** the command in the refusal carries `--phase /srv/phases/mine.json`

#### Scenario: A failing verdict refuses the phase
- **WHEN** the newest `openspec-chain` verdict holds `pass: false`
- **THEN** the driver refuses the phase and quotes that verdict's answer

#### Scenario: An unobserved verdict refuses the phase
- **WHEN** the newest `project-skill` verdict holds no `pass`
- **THEN** the driver refuses the phase and says the probe could not observe its answer

#### Scenario: A verdict from another CLI refuses the phase
- **WHEN** the newest `project-skill` verdict was recorded on CLI 2.1.307 and the phase pins 2.1.337
- **THEN** the driver refuses the phase and names both versions, and the command it names records a verdict on 2.1.337

#### Scenario: A verdict from an older recipe refuses the phase
- **WHEN** the newest `openspec-chain` verdict records a recipe hash that differs from the hash of `arms/openspec/` now
- **THEN** the driver refuses the phase and says the recipe changed since the probe ran

#### Scenario: A verdict under looser limits refuses the phase
- **WHEN** the newest `openspec-chain` verdict ran with a step budget of 40 USD and the phase's is 10
- **THEN** the driver refuses the phase and names the limit and both values

#### Scenario: A verdict under tighter limits is accepted
- **WHEN** the newest `openspec-chain` verdict passed with 100 turns per step and the phase allows 200, all else equal
- **THEN** the driver does not refuse the phase on that account

#### Scenario: A chain verdict from another model refuses the phase
- **WHEN** the newest `openspec-chain` verdict ran on another model than the phase pins
- **THEN** the driver refuses the phase and names both models

#### Scenario: A phase without the arm is not gated by its probes
- **WHEN** a phase lists only `vibe` and `plan-mode`, and `probes/` holds no `project-skill` or `openspec-chain` verdict
- **THEN** the driver does not refuse the phase on that account

#### Scenario: Passing verdicts are printed
- **WHEN** every probe the phase's arms declare has a passing verdict
- **THEN** the driver prints each probe's answer before the first run

#### Scenario: The doctor reports the refusal
- **WHEN** the doctor is given a phase that lists `openspec` and a declared probe has no passing verdict
- **THEN** its probe row fails with the same message, and the only `claude` calls the doctor makes are `--version`
