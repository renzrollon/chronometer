# Spec Delta

## ADDED Requirements

### Requirement: The setup script is presented in the installing section
The installing section SHALL present `sh setup.sh` after the blocks that create the account and before the by-hand install blocks. It SHALL say what the script asks, and that it does not create the account, does not take the token and runs nothing that costs. The by-hand blocks SHALL stay, as the same steps done manually. `README.md` SHALL name the script and link to the guide for it.

#### Scenario: The script comes before the by-hand blocks
- **WHEN** the guide test reads the installing section
- **THEN** it finds a command block that runs `sh setup.sh` after the account-creation blocks and before the first Node download block

#### Scenario: The guide and the script install the same Node
- **WHEN** the Node version in `setup.sh` changes and the Node download lines of the installing section are not updated
- **THEN** the guide test fails and names both versions

#### Scenario: The script's Node meets every floor an arm sets
- **WHEN** an arm's setup raises its Node floor above the version in `setup.sh`
- **THEN** the guide test fails and names the arm and both versions

#### Scenario: The guide never hands the token to the script
- **WHEN** the guide test reads every command block that runs `setup.sh` or `bin/setup.mjs`
- **THEN** none of them sets or passes `CLAUDE_CODE_OAUTH_TOKEN`

#### Scenario: The README no longer denies an installer
- **WHEN** the guide test reads `README.md`
- **THEN** it names `setup.sh` with a link to the guide, carries no command block that runs it, and does not say that the repository ships no installer

### Requirement: The guide states what the script cannot do
The script's subsection SHALL say that the script takes a target's source as a bundle file or a folder and never from a URL, so that a clone by URL stays the by-hand step of the getting-the-code section. It SHALL say that a person with no source for a target ends the script with that target listed as theirs to provide, and that the script's work takes effect in a new login window.

#### Scenario: The limits are in the subsection
- **WHEN** the guide test reads the script's subsection
- **THEN** it finds `--source`, the bundle and folder forms, a sentence that the script does not clone from a URL, and a sentence about opening a new login window

### Requirement: The guide says how to undo the setup on a kept runner
For a runner account that is kept, the cleanup section SHALL name what the script leaves in it: the marked block in the login profile, the line that sources `~/.profile`, and each Node folder under `~/opt`. It SHALL say that the disposable marker in the block goes on declaring the account disposable until the block is deleted.

#### Scenario: A runner that is kept
- **WHEN** the guide test reads the uninstall steps for a kept runner
- **THEN** it finds both marker lines of the block, the disposable marker, `~/opt/node` and `~/opt/node26`, and every profile file the script may have written
