# Spec Delta

## ADDED Requirements

### Requirement: The judge does not see a withheld directory
In a run whose stored record says that its living specs were withheld (`run-driver`, "Rows record the living specs"), every file section under a recorded directory SHALL be stripped from the judged diff, and none of its files SHALL be given as an original. Each run SHALL be stripped by its own record, and every other run SHALL be shown as before.

#### Scenario: A withheld run that made the folder again
- **WHEN** the diff of a run that records `openspec` as withheld adds `openspec/config.yaml`, `openspec/changes/x/tasks.md` and `src/menu.mjs`
- **THEN** the judge is sent the hunks of `src/menu.mjs` and no line of the other two files

#### Scenario: Two groups in one call
- **WHEN** a withheld run and a kept run of one task both add `openspec/config.yaml` and are judged in one call
- **THEN** the diff file of the withheld run holds no line of it, and that of the kept run holds it as before

#### Scenario: A malformed record
- **WHEN** the stored record of a run in the phase is neither null nor a known state with a list of directories
- **THEN** the judge exits non-zero before any model call and names `livingSpecs`
