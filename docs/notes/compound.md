# Compound notes

| id | date | change | file | surprise | rule | source |
|----|------|--------|------|----------|------|--------|
| N1 | 2026-12-15 | three-way-comparison | test/doctor.test.mjs | Living scenario 'A target no task in scope uses is not applicable' is no longer exercised over the shipped phases | Add a runner-lifecycle delta (or amend the scenario) so that the shipped-phase behaviour is specified: target.griddle is checked when a three-way phase is given and is n/a for kettle-only phases. Add a test that runs the doctor over phases/three-way.json. | review |
| N2 | 2026-12-23 | withhold-living-specs | graders/scope.mjs | In a withheld run, the openspec/config.yaml that the OpenSpec CLI creates counts as an out-of-scope edit and fails scope | Confirm with 2.3.0 on a throwaway tree with no openspec/. If it holds, decide before the first keyed phase. For a run whose livingSpecs is withheld, class files under its recorded dirs as spec or artifact edits in scope and strip them from the judge's diff. Cover this with a test and state it in the delta spec. | review |
