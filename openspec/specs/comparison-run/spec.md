# comparison-run Specification

## Purpose
Runs a comparison and its control with one command on a disposable runner: it prepares the runner, runs and measures the control, reads it before the comparison is paid for, then runs, measures and reports the comparison. It can be started again after any stop, and a signal that ends it ends every step it started.

## Requirements

### Requirement: One command runs a comparison and its control
`node bin/compare.mjs <phase>` SHALL take a phase that names a `control` and make, in this order: the readiness check of the phase with its network rows, the control's runs, the planted faults of the control, the control's report, the comparison's runs, the planted faults of the comparison, and the report and the summary of the comparison. The readiness check SHALL be the doctor's, with its rows printed as `node bin/doctor.mjs` prints them. Every other step SHALL be the command an operator would type (`bin/run.mjs`, `bin/mutation.mjs`, `bin/report.mjs`, `bin/summary.mjs`), run as a child with the terminal's input and output. It SHALL refuse, before any child starts: a phase without a `control`; a phase or control that is not valid; a phase one of whose tasks has no folder in the catalog; a `CHRONOMETER_ROOT` that is not the repository the command is in, because the report reads that repository; and a start while another harness command of the same user is running, a second start of this command among them. The command itself and the processes it was started from, a shell or a wrapper, are not another command. When the comparison's runs end with fewer rows than its planned runs, it SHALL still measure and report, say how many runs are missing, and exit 1. When both phases are complete it SHALL exit 0, whatever the status of their rows, and before that it SHALL name every run of the two whose row is not scored, with its phase, run id, status and reason, or say that all are scored. It SHALL make no model call of its own and write no ledger row.

#### Scenario: The steps run in order
- **WHEN** the command runs for a phase whose control is ready and whose every step succeeds
- **THEN** the children start in the order above, the control's before the comparison's, and the command exits 0 after the summary

#### Scenario: The comparison stopped at its ceiling
- **WHEN** the comparison's driver exits 0 with fewer rows than its planned runs
- **THEN** the planted faults are measured and the reports written all the same, the command says how many runs are missing, and it exits 1

#### Scenario: Some runs of a complete comparison are not scored
- **WHEN** every planned run of both phases has a row, one of the control is `capped` and one of the comparison is `harness_failure`
- **THEN** the last lines of the command name both, each with its phase, run id, status and reason, and the command exits 0

#### Scenario: Every run of a complete comparison is scored
- **WHEN** every planned run of both phases has a row and is scored
- **THEN** the command says that all of them are scored, and exits 0

#### Scenario: A phase without a control
- **WHEN** the command is given a phase that names no `control`
- **THEN** it starts no child, says that the phase names no control, and exits 2

#### Scenario: A task that is not in the catalog
- **WHEN** one task of the phase has no folder under `tasks/`
- **THEN** the command starts nothing, not a probe either, names the task and exits 2

#### Scenario: Another harness command is running
- **WHEN** `node bin/run.mjs` of the same user is running when the command is started
- **THEN** it starts nothing, names the running command and exits 2

#### Scenario: A second start of the command
- **WHEN** the command is started while an earlier start of it is still running, between two of its steps
- **THEN** the second start starts nothing, names the first and exits 2

#### Scenario: A wrapper that holds the command's line
- **WHEN** the command is started as `caffeinate -i node bin/compare.mjs spec-backed-4`, from a shell whose own line names another harness command
- **THEN** neither the wrapper nor the shell counts as another command, and the command goes on

#### Scenario: A root that the report does not read
- **WHEN** `CHRONOMETER_ROOT` names another folder than the repository the command is in
- **THEN** it starts nothing, names the variable and exits 2

#### Scenario: The plan is printed and nothing runs
- **WHEN** the command is given `--dry-run`
- **THEN** it prints each command it would run, with the runs and the ceiling of both phases, starts no child and exits 0

### Requirement: The command asks once before it spends
Before its first child the command SHALL print the number of runs and the ceiling in dollars of the control and of the comparison, and each probe it will run with its cap, said as what bounds one step of the probe and with the note that no ceiling covers a probe. It SHALL go on only after a `yes` on its input or with `--yes`. Without a terminal and without `--yes` it SHALL exit 2 and start nothing.

#### Scenario: The operator says no
- **WHEN** the operator answers anything but `yes`
- **THEN** no child starts and the command exits 2

#### Scenario: No terminal and no --yes
- **WHEN** the command runs with its input closed and without `--yes`
- **THEN** it starts no child and exits 2, naming `--yes`

### Requirement: The command prepares a runner that is not ready
When the only rows other than those of the probes that fail are network rows, the command SHALL start nothing, name them and exit 75, because the setup cannot mend a connection. When the readiness check fails another row other than the two rows of the probes, the command SHALL run `node bin/setup.mjs <phase>` once, which asks its own questions, and check again. When such a row still fails it SHALL stop, name the rows, and say to open a new login window and run the command again. When only rows of the probes fail, it SHALL run each probe that the phase's arms declare and that has no passing verdict on the phase's CLI pin, and the probe of the built-in skills when its row fails, then check again and stop when a row still fails. Each step of a chain probe SHALL run under a cap of $10, 200 turns and 45 minutes, the probe of the built-in skills under $1 and 2 turns. A probe that ran and whose verdict does not pass SHALL end the command with exit 1 before another probe is paid for.

#### Scenario: A ready runner
- **WHEN** no row of the readiness check fails
- **THEN** neither the setup nor a probe is started, and the control's runs are the next child

#### Scenario: A runner without its tools
- **WHEN** a tool row fails at the first check and no row fails after the setup
- **THEN** the setup ran once between two readiness checks, and the command goes on

#### Scenario: The profile is not in effect yet
- **WHEN** a row other than the probes' still fails after the setup
- **THEN** the command starts no run, names the failing rows, says to open a new login window and run it again, and exits 1

#### Scenario: A probe without a verdict
- **WHEN** only the row of the probes fails, because the chain probe of one arm has no verdict
- **THEN** that probe runs under its cap, no other probe runs, and the readiness check is made again

#### Scenario: A probe that did not pass
- **WHEN** three probes have no verdict and the first one runs and records that it did not pass
- **THEN** the other two are not started, the readiness check is not made again, and the command exits 1 naming the probe

#### Scenario: The network is away when the command starts again
- **WHEN** the command is run again after an exit 75 and only the rows `net.api` and `net.github` fail
- **THEN** neither the setup nor a run is started, the command names both rows and exits 75

### Requirement: The control is read before the comparison is paid for
After the control's report and before the first run of the comparison, the command SHALL read the control's rows. A run passes when it is scored and its `workflow-complete` criterion is `pass`. An arm of the control passes when at most one of its planned runs does not pass and each task has a run of it that passes. When the control holds fewer rows than its planned runs, or an arm does not pass, the command SHALL stop before the comparison, name each arm with the runs that did not pass and their status and reason, and exit 3. It SHALL say that the plan has to be changed before more is paid for, unless every arm would pass if its missing runs passed: then it SHALL say that the control is not complete and that the same command makes the missing runs. The command SHALL also apply the rule to the rows that exist before it starts or continues the control: when an arm can no longer pass, whatever the missing runs give, it SHALL start nothing, name the arm and exit 3.

#### Scenario: Both workflows work without the specs
- **WHEN** every run of the control is scored and completed its workflow
- **THEN** the comparison's runs start

#### Scenario: One run of an arm did not finish
- **WHEN** one of an arm's four runs of the control was capped and the other three pass, one of them on each task
- **THEN** the arm passes, the capped run is named, and the comparison's runs start

#### Scenario: A workflow that cannot work without the specs
- **WHEN** both runs of one arm on one task did not complete their workflow
- **THEN** the command starts no run of the comparison, names the arm and the two runs, and exits 3

#### Scenario: The control stopped at its ceiling
- **WHEN** the control's runs ended with fewer rows than its planned runs
- **THEN** the command starts no run of the comparison, says how many runs are missing and that the control is not complete, and exits 3

#### Scenario: A control that can no longer pass
- **WHEN** both runs of `interlock` on one task have a `harness_failure` row and the other runs of the control have none
- **THEN** the command starts no child, says that `interlock` does not pass and that the plan has to be changed, and exits 3

### Requirement: A step that fails stops the command, and the command can be run again
When a child exits non-zero the command SHALL start no further child, name the step and its exit code, and exit 1, or 75 when the driver exited 75 for a usage limit, a server error of the API, no connection to it or a setup that failed. What it says after a 75 SHALL be true of each of them. It SHALL keep no state of its own: run again, it makes the same steps, in which the driver skips every cell that has a row, planted faults are measured only for runs without a record, and the reports are written again.

#### Scenario: The driver meets a usage limit
- **WHEN** the comparison's driver exits 75
- **THEN** the command exits 75, names the step, and says to run the same command again when the limit has passed

#### Scenario: The driver meets a server error or has no connection
- **WHEN** the control's driver exits 75 because the API was overloaded
- **THEN** the command exits 75, starts nothing further, and says to run the same command again when that has passed

#### Scenario: The API refuses the token
- **WHEN** the comparison's driver exits 1 because the API refused the token
- **THEN** the command exits 1 and says to run the same command again when what the driver says is put right

#### Scenario: The second start after an interruption
- **WHEN** the command is started again after the control was complete and half of the comparison had run
- **THEN** no cell that has a row runs again, the gate reads the same rows and lets the comparison go on, and only the missing runs are paid for

#### Scenario: A run whose planted faults could not be measured
- **WHEN** `bin/mutation.mjs` exits non-zero for the control
- **THEN** the command stops before the control's report and names that step

### Requirement: A signal that ends the command ends what it started
On SIGINT, SIGTERM or SIGHUP the command SHALL pass the signal on to its child, start nothing further and exit non-zero. The driver, the probe command and the command of the planted faults SHALL each, on any of the three, end the step or test under way with its whole process group before they exit, also when the signal reaches them twice, as it does from a terminal and from this command together. A run that was interrupted while it was graded SHALL get no row: its grading commands end with the terminal's signal and would read as failed.

#### Scenario: Ctrl-C at the terminal during a run
- **WHEN** the driver gets SIGINT from the terminal and again from the command
- **THEN** it ends the step under way with its process group once, the run gets no row, and no session of that run is left running

#### Scenario: The terminal goes away
- **WHEN** the terminal that the command was started in is closed while a run is under way
- **THEN** the driver ends the step under way with its process group, and the next start makes that run again

#### Scenario: An interrupt while a run is graded
- **WHEN** the driver is interrupted after a run was captured and before its row is written
- **THEN** the run gets no row, is named as abandoned, and is made again at the next start

#### Scenario: An interrupt during a probe
- **WHEN** the command is interrupted while a chain probe runs
- **THEN** the probe ends the step under way with its process group and writes no verdict

#### Scenario: A signal sent to the command alone
- **WHEN** SIGTERM is sent to the command and not to its child
- **THEN** the child gets it from the command and stops what it started
