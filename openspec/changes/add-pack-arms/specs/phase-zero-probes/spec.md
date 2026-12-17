# Spec Delta

## ADDED Requirements

### Requirement: Pack chain probes
The harness SHALL provide the probes `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`. Each runs its arm's `setup.sh` and then the arm's declared steps on T1's brief and contract, under the driver's continuation rules, gate limit and fired check, and judges each stage as `openspec-chain` does. Stages are named by the stage names the steps declare.

#### Scenario: Stages are the arm's steps
- **WHEN** the `mattpocock-chain` probe reads the arm's four declared steps
- **THEN** it records the stages `grill`, `spec`, `tickets` and `implement`, in that order

#### Scenario: A chain with a task list reaches the end
- **WHEN** the five stages of `spec-kit-chain` each end without a stall and every task under `specs/` is checked
- **THEN** the answer begins `yes`, `pass` is `true`, and the verdict records the feature's name, its tasks checked and in total, and the arm's recipe hash

#### Scenario: A chain that leaves a ticket open fails
- **WHEN** the repeats of the `implement` stage of `mattpocock-chain` run out with one ticket still open
- **THEN** the answer begins `no` and names `implement` and the `repeat:` reason, and `pass` is `false`

#### Scenario: A step that writes no plan stops the chain
- **WHEN** the `plan` stage of `superpowers-chain` ends its repeats with no file under `docs/superpowers/plans/`
- **THEN** the answer begins `no` and names `plan`, `implement` is recorded as not run, and `pass` is `false`

#### Scenario: A failed setup is unobserved
- **WHEN** the spec-kit arm's `setup.sh` exits non-zero because `uv` is not at the pin
- **THEN** the answer begins `unobserved` and quotes the setup's message, the verdict holds no `pass`, and no `claude` step is spawned

### Requirement: A chain checks that its arm fired after the first call
Every chain probe SHALL check the plugins and skills that `system/init` lists on the first call of its first `claude` stage, before any repeat or gate prompt. A failure SHALL end that stage `not fired`, whatever else the call came to, and the answer SHALL name the missing plugins or extra skills. The whole fired check, the bootstrap marker included, SHALL run on that stage's events when it ends `done` or `stalled`, and its failure SHALL outrank `stalled`.

#### Scenario: A plugin that did not load fails the chain at once
- **WHEN** the first call of `superpowers-chain`'s `plan` stage carries a `system/init` that does not list the plugin `superpowers`, and no plan file exists
- **THEN** no continue prompt is sent, the answer begins `no` and names `plan`, `not fired` and `superpowers`, and the later stages are recorded as not run

#### Scenario: A missing marker outranks a stall
- **WHEN** an arm that declares a bootstrap marker has a first stage that stalls on its repeat, and no assistant turn of that stage shows the marker
- **THEN** the stage is recorded as `not fired`, not `stalled`, and the answer names the marker

### Requirement: A chain without a task list needs changed source
For an arm that declares no task list, a chain probe SHALL pass only when every stage was done, the arm's `workflow-complete` criterion passes, and at least one file under the target's source paths differs from the scaffold commit. The verdict SHALL record how many do, and SHALL record the task counts as `unobserved` with the reason, never as zero.

#### Scenario: A plan and changed source pass
- **WHEN** both stages of `superpowers-chain` are done, the plan file exists and three files under `src/` differ from the scaffold commit
- **THEN** `pass` is `true`, the verdict records 3 changed source files and names the plan file, and the answer claims no task count

#### Scenario: A plan alone does not pass
- **WHEN** both stages are done and the plan file exists, and no file under the target's source paths changed
- **THEN** the answer begins `no` and says that no source file changed, and `pass` is `false`

#### Scenario: Uncommitted source counts
- **WHEN** the arm left a new file under `src/` that it did not commit
- **THEN** that file is counted as changed

#### Scenario: An arm with a task list is judged as before
- **WHEN** `openspec-chain` or `interlock-chain` ends with every task checked
- **THEN** its verdict holds the same facts and the same answer as before this requirement

### Requirement: A chain runs on the arm's work branch
A chain probe SHALL check out the arm's declared work branch, with T1 as its task, before it runs `setup.sh`, as the driver does.

#### Scenario: Superpowers is set up on its branch
- **WHEN** `superpowers-chain` starts for an arm that declares the branch `eval/{task}`
- **THEN** the work tree is on `eval/T1` when `setup.sh` runs

#### Scenario: An arm without a branch stays where it is
- **WHEN** `spec-kit-chain` starts
- **THEN** no branch is created for it

### Requirement: Pack chains are capped and recorded like a run
The three pack chain probes SHALL take their step budget, turn and wall-clock caps from the phase named by `--phase`, with a cap flag replacing that one cap, and SHALL record the phase id, the model, the caps as they applied, the gate limit and the arm's recipe hash. They SHALL refuse to start on the conditions on which `openspec-chain` does.

#### Scenario: A chain without caps is refused
- **WHEN** `node bin/probe.mjs superpowers-chain` runs on `phase-0`, whose caps are null, with no cap flag
- **THEN** it exits non-zero before any spawn, names the missing caps and `--phase`, and writes no verdict

#### Scenario: A verdict from the smoke phase vouches for the full phase
- **WHEN** `superpowers-chain` passed under `packs-smoke`, and `packs` allows no less on any cap
- **THEN** the driver does not refuse `packs` on account of that probe's limits

#### Scenario: A chain run below the phase's caps vouches for the phase
- **WHEN** `superpowers-chain` ran with `--phase packs-smoke --max-budget-usd 10 --max-turns 200 --timeout-minutes 45` and passed
- **THEN** its verdict records those three limits and the phase's gate limit, and neither `packs-smoke` nor `packs` refuses it on account of them

### Requirement: User-only plugin slash probe
The harness SHALL provide a `plugin-slash-user-only` probe: the `plugin-slash` question asked of plugin skills that only a user may call (`disable-model-invocation: true`), in two forms, because the `mattpocock` arm sends its commands both ways. The `fresh` form calls one such skill in a new session; the `resumed` form calls a second one, with its own marker, in that session. Like `plugin-slash`, it records no recipe and no limits.

#### Scenario: The plain probe is unchanged
- **WHEN** `plugin-slash` runs
- **THEN** it makes one call, its marker skill carries no `disable-model-invocation` line, and its verdict does not vouch for `plugin-slash-user-only`

### Requirement: User-only slash verdict
The `plugin-slash-user-only` verdict SHALL record each form as `expanded`, `not expanded` or `unobserved`. `pass` SHALL be `true` only when both markers came back, and `false` when both calls were observed and a marker did not. When a call ended in a cap, a usage limit, an API error or no result, or the fresh call gave no session to resume, the answer SHALL begin `unobserved`, the verdict SHALL hold no `pass`, and the probe SHALL exit non-zero.

#### Scenario: The user-only skill expands in both forms
- **WHEN** both calls end in success and each reply holds its own marker
- **THEN** the answer begins `yes` and `pass` is `true`

#### Scenario: The user-only skill does not expand on resume
- **WHEN** the fresh call's reply holds its marker and the resumed call ends in success without its own
- **THEN** the answer begins `no` and names the resumed form, `pass` is `false`, and a phase that lists `mattpocock` is refused

#### Scenario: A form that was not observed records no pass
- **WHEN** the fresh call's marker came back and the resumed call ended in a cap
- **THEN** the answer begins `unobserved` and names the resumed form, and the verdict holds no `pass`

## MODIFIED Requirements

### Requirement: Readiness probes are run by name
`node bin/probe.mjs all` SHALL run every probe that is not a readiness probe: `exit-plan-mode`, `superpowers-bootstrap`, `speckit-mktemp` and `builtin-skills`. It SHALL then print every readiness probe, none of which it ran, with the command that runs one for a phase: `plugin-slash`, `plugin-slash-user-only`, `project-skill`, `openspec-chain`, `interlock-chain`, `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`. The probe command's `--phase` SHALL accept what the driver accepts: a phase id or a path to a phase file, with the same key aliases. The command SHALL use the same harness root as the driver for the phase, the arm and the verdict.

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
- **THEN** no new verdict is written for any readiness probe, and the output names each of the eight with `node bin/probe.mjs <probe> --phase <phase>`
