# Spec Delta

## ADDED Requirements

### Requirement: Lint packages row
The doctor SHALL report one row, `tool.eslint-packages`, for `eslint-plugin-sonarjs`, `@typescript-eslint/parser` and `typescript`. It SHALL find each as the graders do, from the `eslint` on the doctor's own `PATH`: the plugin and the parser as that `eslint` resolves them, and `typescript` as each of the two loads it. It SHALL pass only when each is at its grader pin. A failing row SHALL name each package that is missing or at another version, and give one `npm install` command for all three. When that `eslint` is not found, the row SHALL be `unobserved`. The doctor SHALL report the row, and name the three packages to the setup as needed, whenever it does so for `eslint`: for every phase and with no phase, whichever targets the phase uses.

#### Scenario: Every package at its pin
- **WHEN** the three packages are found from the `eslint` on the doctor's own `PATH`, each at its grader pin
- **THEN** the row passes and names each package with its version

#### Scenario: One package at another version
- **WHEN** the `typescript` that the parser loads reports a version other than its pin, and the other two are at theirs
- **THEN** the row fails, names `typescript` with the version found and the pin, and its fix is one `npm install` command naming all three packages at their pins

#### Scenario: A package that is missing
- **WHEN** that `eslint` cannot resolve `@typescript-eslint/parser`
- **THEN** the row fails and names it as missing

#### Scenario: No eslint to look from
- **WHEN** `eslint` is not on the doctor's own `PATH`
- **THEN** the row is `unobserved` with that reason, and the `eslint` row fails as before

#### Scenario: The packages are needed whenever eslint is
- **WHEN** the doctor runs for a phase, and again with no phase
- **THEN** both times it reports the row, and names the three packages to the setup as needed, as it names `eslint`
