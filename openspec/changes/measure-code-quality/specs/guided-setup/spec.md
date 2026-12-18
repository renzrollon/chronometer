# Spec Delta

## ADDED Requirements

### Requirement: Lint packages are installed with eslint
When the doctor's `tool.eslint-packages` row fails, and whenever the setup installs `eslint` itself, the setup SHALL install `eslint-plugin-sonarjs`, `@typescript-eslint/parser` and `typescript` at their grader pins, in the npm step and under the prefix it uses for the other npm tools. It SHALL take each version from the grader pin file and hold none of its own. The row SHALL be classed as fixed by setup. The second case covers an account with no `eslint`, where the row is `unobserved` and not failing. When the row passes and `eslint` needs no install, the plan SHALL hold no step for these packages.

#### Scenario: A runner set up before the packages were pinned
- **WHEN** the setup runs on an account where `eslint` is at its pin and none of the three packages is installed
- **THEN** the plan holds one npm step that names the three packages at their pins and no `eslint`, and after it the `tool.eslint-packages` row passes
- **AND** the plan does not list that row among those left for a person

#### Scenario: Private copies of typescript are replaced
- **WHEN** the parser and the plugin each hold a `typescript` of their own at another version, because an earlier install did not name it
- **THEN** the same npm step leaves one `typescript`, at its pin, which both load, and the `tool.eslint-packages` row passes

#### Scenario: A fresh account
- **WHEN** the setup runs on an account with no npm tool installed
- **THEN** one npm command installs `eslint` and the three packages together, each at its pin, under `~/.npm-global`

#### Scenario: A pin bump is followed without an edit
- **WHEN** the pin of `typescript` in the grader pin file changes and the setup runs
- **THEN** the npm command names the new version, with no edit to the setup

#### Scenario: Packages already at their pins
- **WHEN** the `tool.eslint` and `tool.eslint-packages` rows pass
- **THEN** the plan holds no step that names any of the three packages
