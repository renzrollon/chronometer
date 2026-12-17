# Spec Delta

## ADDED Requirements

### Requirement: Packs phases are shipped
The harness SHALL ship `packs-smoke` and `packs` for the pack arms `spec-kit`, `superpowers` and `mattpocock`, on the model, effort, CLI pin and permission mode of `three-way`, each with one repetition and every cap set. `packs-smoke` SHALL list one or more pack arms and no other arm, on T1 and `griddle-1`, with `smoke: true`. `packs` SHALL list `vibe` and one or more of the pack arms that `packs-smoke` lists, on the tasks of `three-way`. As shipped, both list all three pack arms.

#### Scenario: The smoke phase is one run per arm and task
- **WHEN** `phases/packs-smoke.json` is read
- **THEN** it validates with every cap positive, its arms are pack arms, its matrix holds two runs for each arm, and a report of it is labelled `smoke`

#### Scenario: The comparison phase has its own control
- **WHEN** `phases/packs.json` is read
- **THEN** it validates with every cap positive, it lists `vibe`, every other arm it lists is in `packs-smoke`, and its matrix holds four runs for each arm, `vibe` included

#### Scenario: The caps are set
- **WHEN** the caps of both files are read
- **THEN** `packs-smoke` has a step budget of 30 USD, 400 turns, 90 minutes, a gate limit of 3 and a ceiling of 240 USD, and `packs` has 100 USD, 2000 turns, 120 minutes, a gate limit of 3 and a ceiling of 600 USD

#### Scenario: The runs get the limits that three-way gave
- **WHEN** `packs` is compared with `three-way`
- **THEN** their tasks, per-step caps, gate limit, model, effort, CLI pin and permission mode are equal

#### Scenario: One set of probe verdicts serves both phases
- **WHEN** the per-step caps and the gate limit of `packs-smoke` are compared with those of `packs`
- **THEN** none is above, so a readiness verdict recorded under `packs-smoke` is not refused by `packs` on account of its limits

#### Scenario: Taking an arm out leaves the phases valid
- **WHEN** `superpowers` is removed from both packs phase files
- **THEN** both still validate and meet every scenario of this requirement, with four runs in `packs-smoke` and twelve in `packs`

#### Scenario: The published phase is left alone
- **WHEN** `phases/three-way.json` and `phases/three-way-smoke.json` are read after this change
- **THEN** they are as they were, and no pack arm is in either

### Requirement: Three-way phases as shipped
The harness SHALL ship two phase files on the model and CLI pin of the other shipped phases, each with one repetition, effort `high` and every cap set. `three-way-smoke` SHALL list `vibe`, `plan-mode` and `openspec` on T1 and `griddle-1`, with `smoke: true`. `three-way` SHALL list `vibe`, `plan-mode`, `openspec` and `interlock` on T5, T8, `griddle-5` and `griddle-6`. The driver SHALL refuse either phase while a cap is null.

#### Scenario: The smoke phase is six runs
- **WHEN** `phases/three-way-smoke.json` is read
- **THEN** it validates with every cap positive, its matrix holds six runs, and a report of it is labelled `smoke`

#### Scenario: The comparison phase is sixteen runs
- **WHEN** `phases/three-way.json` is read
- **THEN** its matrix of four arms, four tasks and one repetition holds sixteen runs, and its caps are a step budget of 100 USD, 2000 turns, 120 minutes and a ceiling of 600 USD

#### Scenario: The comparison phase is refused until its caps are set
- **WHEN** `node bin/run.mjs three-way` runs on a copy of the phase whose four caps are null
- **THEN** the driver refuses the phase before any model call, names each null cap, and writes no ledger row

#### Scenario: The smoke caps do not undercut the probes
- **WHEN** the per-step caps of `three-way-smoke` are compared with those of `openspec-smoke`
- **THEN** they are equal, so a readiness verdict recorded under one phase is not refused by the other on account of its limits

## REMOVED Requirements

### Requirement: Three-way phases are shipped
**Reason**: It describes nine tasks, three repetitions, null caps and an eight-run smoke phase. Commits ec75f48, 3b29ccd and 013cf37 cut the shipped files to four tasks, one repetition and set caps, and their tests follow the files. Two of its scenario titles carry the old counts, so it cannot be modified in place.
**Migration**: "Three-way phases as shipped" states what is shipped. No phase file or test changes.
