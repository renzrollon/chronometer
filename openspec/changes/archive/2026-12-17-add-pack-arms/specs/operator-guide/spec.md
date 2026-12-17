# Spec Delta

## ADDED Requirements

### Requirement: Packs comparison from an existing runner
The guide SHALL hold a section, `The packs comparison`, after the three-way one, for an operator whose runner has finished the preparation steps of the three-way section. Its steps SHALL run from the doctor to the report, in the order the first scenario gives, and SHALL leave out nothing that the driver refuses a phase without.

#### Scenario: The steps are in order
- **WHEN** the guide test reads that section's command blocks
- **THEN** it finds, in this order: `node bin/doctor.mjs packs-smoke`; the probes `project-skill`, `plugin-slash`, `plugin-slash-user-only`, `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`, each with `--phase packs-smoke`, and the three chains also with `--max-budget-usd 10 --max-turns 200 --timeout-minutes 45`; `node bin/run.mjs packs-smoke`; `node bin/doctor.mjs packs`; `node bin/run.mjs packs`; `node bin/judge.mjs packs`; and `node bin/report.mjs packs`

#### Scenario: The section says what it builds on
- **WHEN** a reader starts the section
- **THEN** it names the steps of the three-way section that have to be done first, the backup among them, and says that spec-kit needs `uv` at its pin

#### Scenario: The probe step states what the chains may cost
- **WHEN** a reader reaches the chain probes
- **THEN** the guide says that each runs under the caps its command gives, that no phase ceiling bounds a probe, and that the worst case is the chain's number of calls times the step budget: 200 USD for `spec-kit-chain`, 110 USD for `superpowers-chain` and 160 USD for `mattpocock-chain` at 10 USD a call
- **AND** it says that the expected cost of each is about one T1 run, and that it is unmeasured
- **AND** it says to run the three chains with the flags it gives, not with the command that the doctor or the driver prints, which carries no cap flag and so runs at the smoke phase's caps

### Requirement: An arm that cannot finish is taken out
The guide SHALL tell the operator what to do with each answer of a pack's readiness probes, and with a pack whose probes passed and whose run in `packs-smoke` did not end `ok`. A `no` from a single-call probe, or from a chain stopped at a stage that is neither `not fired` nor `capped`, takes the arm out of both packs phase files before either has a row. A cap does so only at the cap of `packs`. No other answer takes an arm out.

#### Scenario: A chain answers no
- **WHEN** a reader looks for what to do after `superpowers-chain` answers `no`, and the stage it stopped at is neither `not fired` nor `capped`
- **THEN** the guide says to take `superpowers` out of `phases/packs-smoke.json` and `phases/packs.json`, to commit, and to note the answer in the arm's `NOTES.md`

#### Scenario: A single-call probe answers no
- **WHEN** `plugin-slash-user-only` answers `no` on its resumed form
- **THEN** the guide says that mattpocock's commands would not run in that form, to take `mattpocock` out of both packs phase files, to commit, and to note the answer in its `NOTES.md`
- **AND** it says that rewriting the arm's prompts instead is a recipe change of its own, after which every probe of the arm is run again

#### Scenario: A chain was not observed
- **WHEN** the answer begins `unobserved`
- **THEN** the guide says to rerun the probe, and that the arm is not judged by it

#### Scenario: A cap stopped the chain
- **WHEN** the answer names a cap
- **THEN** the guide says to raise that cap's flag, to no more than the same cap of `packs-smoke`, and rerun the probe; and, past that, to raise the cap in `phases/packs-smoke.json`, to no more than the same cap of `packs`, before that phase has a row, and commit the file first
- **AND** it says that a chain still capped at the cap of `packs` takes the arm out, as a `no` does
- **AND** it says to work out the chain's worst case at the raised cap before each rerun, because the cost grows with it: at the cap of `packs`, 2000 USD for `spec-kit-chain`

#### Scenario: The arm did not fire
- **WHEN** the answer names `not fired`
- **THEN** the guide says that this is no verdict on the arm's workflow and that the arm is not taken out on it
- **AND** for a missing plugin it says to check the arm's clone and the setup's output; for extra skills, to find where they came from, the runner's own skills or a pattern missing from the arm's `expectedSkills`, which is a recipe fix of its own; and then to rerun the probe

#### Scenario: A pack fails in the smoke phase
- **WHEN** `packs-smoke` has run and an arm's run on a task did not end `ok`
- **THEN** the guide says to read that run before `packs`, and then either to take the arm out of `phases/packs.json` alone, which has no row yet, and note why in its `NOTES.md`, or to fix its recipe or cap, rerun its probes when the recipe changed, and smoke it again in a new phase file of its own, because `packs-smoke` already has rows

### Requirement: The packs results are read through vibe
The guide SHALL say how the results of `packs` relate to those of `three-way`: the report compares arms within one phase only, each phase has its own `vibe` runs, and a pack is set beside an arm of `three-way` by each one's difference from `vibe` in its own phase. It SHALL say that no p-value covers such a pair.

#### Scenario: A reader wants superpowers against openspec
- **WHEN** a reader looks for how to compare an arm of one phase with an arm of the other
- **THEN** the guide says to compare their differences from `vibe`, and to check first that the two sets of `vibe` runs agree
