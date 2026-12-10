# phase-zero-probes Specification

## Purpose
Answers, with one cheap headless run each, the open questions the arm recipes depend on, before any matrix cell spends money on an assumption.

## Requirements

### Requirement: Five probes
The harness SHALL provide five probes. Each runs in the same isolation as a matrix run, in a scratch work directory created from the baseline snapshot, never from this repository or a kettle checkout.

| Probe | Question |
|---|---|
| `exit-plan-mode` | What does `ExitPlanMode` do under `-p` with no permission-prompt tool: a denial in `permission_denials`, or a continued session? Where under the config directory is the plan file written? |
| `plugin-slash` | Does a `/<plugin>:<skill>` at the start of a `-p` prompt expand for a `--plugin-dir` plugin on the pinned CLI? |
| `superpowers-bootstrap` | Does the superpowers SessionStart bootstrap appear in the stream when loaded with `--plugin-dir`? |
| `speckit-mktemp` | Does spec-kit's `setup-plan.sh` succeed under the run's permission mode? |
| `interlock-chain` | Does `/interlock:spec` → `interlock ready` → `interlock-run <change> --host claude` complete from a scratch clone? |

#### Scenario: Probe records a verdict with evidence
- **WHEN** a probe finishes
- **THEN** it writes `probes/<probe>/<stamp>/verdict.json` with `answer`, `evidence` (event types and excerpts from the stream) and the full stream, and exits 0 even when the answer is "no"

#### Scenario: Probe refuses to run inside this repository
- **WHEN** a probe's scratch root resolves inside this repository or the kettle checkout
- **THEN** it exits non-zero before spawning `claude`

### Requirement: Built-in skill baseline
The harness SHALL provide a `builtin-skills` probe. It runs one no-plugin `-p` call on the pinned CLI and writes the `system/init.skills` list to `probes/builtin-skills.json`, together with the CLI version it observed. Process capture SHALL read this file to tell built-in skills from leaked ones.

#### Scenario: Baseline is tied to the CLI pin
- **WHEN** `probes/builtin-skills.json` records a CLI version different from the phase's pin
- **THEN** the driver refuses the phase and asks for the probe to be rerun

### Requirement: Probes gate the first phase
The driver SHALL refuse to start phase `phase-0` unless every probe, including `builtin-skills`, has a verdict file. It SHALL print each verdict's answer before the first run.

#### Scenario: Missing probe verdict
- **WHEN** `probes/plugin-slash/` holds no verdict
- **THEN** the driver refuses phase-0 and names the probe
