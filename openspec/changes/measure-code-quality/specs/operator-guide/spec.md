# Spec Delta

## MODIFIED Requirements

### Requirement: Explains the results
The reading section SHALL explain:
- each report section, the quality section among them;
- the run statuses and which are scored;
- every criterion and what pass, fail, `measured`, unobserved and n/a mean for it;
- the `underpowered`, `uncalibrated`, `chosen afterwards`, `partial` and `smoke` labels;
- where each per-run file lives, `judge.1.json` included;
- what the judge is given, and that its list of unmet requirements is information only.

It SHALL show `bin/summary.mjs` as the per-run reading.

#### Scenario: Every criterion is explained
- **WHEN** the guide test collects the criterion ids the graders can emit, plus `workflow-complete` and `autonomy`
- **THEN** each id appears in the reading section, `change-complexity` and `change-duplication` among them

#### Scenario: A measurement is not explained as a pass
- **WHEN** the guide test reads the row of the criteria table that holds `complexity`
- **THEN** that row holds every id of the harness's list of measurements and the word `measured`, and no other row holds one of those ids

#### Scenario: The guide says what the judge sees
- **WHEN** the guide test reads the reading section
- **THEN** it says that the judge reads the brief and the contract and that hidden tests stay the measure of correctness, and nothing in the guide says that the judge does not see the brief
