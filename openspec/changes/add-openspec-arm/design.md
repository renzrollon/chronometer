# Design

## Context

See `proposal.md` for why. The evidence, including what OpenSpec 2.3.0 was observed to install, is in `.claude/handoff/explore-add-openspec-arm-20261214-192357.md`.

Line numbers in this document are those of commit `ee91008`. `pluggable-eval-targets` has since been built in this checkout and moved much of that code (decision 2), so find code by the function or test name, not by the number.

What the code does today, and what shapes the approach:

- **An arm is three files** (`lib/catalog.mjs:34`). `setup.sh` runs under `/bin/sh` in the work tree after the baseline commit. Everything it writes is committed as `scaffold: <arm>`, which is the grading base and the base tree for discovery (`bin/run.mjs:585-607`).
- **The arm list is closed in one place.** `validateCatalog` rejects a directory outside `ARM_NAMES` (`lib/catalog.mjs:387`). The driver, the doctor, the report and the plots already take an arm they do not know.
- **The driver already has what the recipe needs:** token discovery that excludes the scaffold's tree (`lib/catalog.mjs:145-158`), `repeatUntil.resultPattern` (`lib/gate.mjs:39-48`), evidence globs on the final tree (`lib/fired.mjs:134-163`). It substitutes tokens in a step's own prompt only (`bin/run.mjs:871`); a continue prompt is sent as written (`lib/gate.mjs:85`). An evidence glob proves that a path exists, not what the file holds.
- **Two environment lists.** `RUN_VARIABLES` (`bin/run.mjs:90`) reaches run steps and `setup.sh`. `ALWAYS` (`lib/env.mjs:17-20`) reaches every child, because both `cleanChildEnv` and `gradingEnv` end with it.
- **Probes** are a table of functions (`bin/probe.mjs:218-373`). A verdict has an `answer` string and no pass or fail. `probeGate` gates `phase-0` only, on the five ids in `PROBE_IDS`, and a "no" passes (`bin/probe.mjs:520-535`).
- **The fired check cannot see a slash prompt that did not expand** (`lib/fired.mjs:94-97`), and `workflow-complete` is a criterion that never changes a run's status (`bin/run.mjs:1195`).

Decisions carried from the brief and not acted on here: what is left for later changes (D14).

## Goals / Non-Goals

**Goals:**
- A phase can list `openspec`, and every run of it is set up the same way on any runner.
- The arm cannot record a row unless its skills were shown to expand and its chain was shown to reach an implemented change, on the phase's CLI and the arm's current recipe.
- The arm has the shape of plan-mode then implement: explore and propose plan, apply implements, and the run ends there (D24). Its `workflow-complete` means implemented (D21).
- No stored run regrades differently, and scope means what it meant in the published phase (D10).
- No requirement that `pluggable-eval-targets` modifies is modified here (D2).

**Non-Goals:**
- Running a probe or a phase.
- Gating the Interlock or plan-mode arms through declared probes. The mechanism is general; only `openspec` declares probes here (D14).
- Changing `phase-0`, `phase-1` or `phase-2`, or the `phase-0` gate (D16).
- A driver predicate that reads `tasks.md` (D6). The end-of-run criterion reads it (D21); no step waits on it.
- An archive step, or any measure of OpenSpec after implementation (D24).
- A task list on the Interlock arm (D21).
- Editing `phases/plan-mode-smoke.json` (D13).

## Decisions

### 1. One change, six capabilities (D1)

The arm, its completeness check, its environment switch, its pin rule, its probes and its smoke phase land together. An arm without its gate can record rows while not running its workflow, so the gate is part of "ready". The width is six delta specs, under Interlock's limit of eight.

*Alternative rejected:* leave the probes to `workflow-probes`. That ships an arm nothing vouches for.

### 2. Builds on `pluggable-eval-targets` (D2)

That change was built in this checkout on 2026-12-14, while this one was being reviewed. It is recorded as this change's base in `depends-on.json`. It has to be committed before this change is shipped, so that the two do not mix in one commit. What it means here:

- `prepareRun` now commits the scaffold through `commitTree({ dir, target, subject })`, which keeps a target's dependency copy out of the commit. The scaffold code this change shares with the probe therefore takes a `target` too.
- No requirement that change modifies is modified here. The one-pin doctor rule is an ADDED requirement in `runner-lifecycle`, because that change rewrites `Tool requirements`. In `process-capture` only `Workflow evidence` is modified; that change modifies `Leakage audit`.
- New code and tests follow its rules: `protectedRoots` takes no `kettleRepo`, a target comes from `lib/targets.mjs`, and `test/targets-guard.test.mjs` stays green.

Six functions of `bin/run.mjs` are needed by the probe, and `bin/run.mjs` imports `bin/probe.mjs`, so the probe cannot import them back. They move to `lib/`:

| Function | New home |
|---|---|
| `treeState`, `withoutDeps`, `commitTree` | `lib/workdir.mjs` |
| `runProtectedRoots` | `lib/scratch.mjs`, re-exported by `bin/run.mjs` |
| `normalizePhase`, `phasePathOf` and `PHASE_KEY_ALIASES` | `lib/phase.mjs`; `bin/run.mjs` re-exports them, so `bin/doctor.mjs` and the tests import what they import today |

### 3. The recipe

The arm has the shape of the plan-mode arm (D24). Steps 1 and 2 plan, step 3 implements, and the run ends there.

`arms/openspec/arm.json` (D3, D5, D6, D8, D21):

```json
{
  "name": "openspec",
  "source": null,
  "pins": { "openspec": "2.3.0" },
  "load": { "method": "none" },
  "expectedPlugins": [],
  "expectedSkills": ["openspec", "openspec-*"],
  "bootstrapMarker": null,
  "probes": ["project-skill", "openspec-chain"],
  "discover": { "change": { "glob": "openspec/changes/*", "lastSegment": true } },
  "evidence": ["openspec/changes/**/tasks.md"],
  "taskList": "openspec/changes/**/tasks.md",
  "steps": [
    { "kind": "claude", "prompt": "/openspec-explore {brief}", "flags": [], "resume": "none" },
    {
      "kind": "claude",
      "prompt": "/openspec-propose the change explored above: everything the task brief and its contract ask for.",
      "flags": [],
      "resume": "last"
    },
    {
      "kind": "claude",
      "prompt": "/openspec-apply-change {change}",
      "flags": [],
      "resume": "none",
      "repeatUntil": {
        "resultPattern": "\\b(\\d+)/\\1 tasks complete|Implementation Complete",
        "max": 3,
        "continuePrompt": "No human is available. Take your own recommended answer, record it, and continue until every task is checked."
      }
    }
  ]
}
```

- **Pin (D3).** 2.3.0, the version `arms/interlock/arm.json` pins, so one binary serves both spec arms.
- **Sessions (D5).** Explore keeps its findings in the conversation and writes no file, so propose resumes that session. OpenSpec's README tells the user to clear context before implementation, so apply starts a new one.
- **Propose does not repeat the brief.** The resumed session already holds it. For T10 the contract alone is 30 KB.
- **`{change}` (D8).** The same discovery the Interlock arm uses. `openspec init` writes `openspec/changes/archive/.gitkeep`, so `openspec/changes/archive` is in the scaffold's tree and is not a candidate. If propose creates no change, or two, the run stalls with a `discover:` reason before the apply step spends anything.
- **Apply's repeat (D6).** The skill ends with `**Progress:** N/N tasks complete` under `## Implementation Complete`, or pauses with a question after partial work. The driver's gate rule resumes a step only when the tree is unchanged, so it never resumes a paused apply. The back-reference `(\d+)/\1` matches `7/7` and not `7/17`.
- **The continue prompt holds no token (D20).** The driver would send `{change}` there as those eight characters. The resumed session already holds the change's name and the apply skill's instructions, so the prompt needs neither.
- **No archive step (D24).** Plan-mode and Interlock both end at implementation, so a fourth OpenSpec stage would add cost and time to one arm only. The archive and sync skills are still installed, and apply's closing message suggests archiving, so the autonomy block tells apply to stop.
- **Evidence (D21).** The workflow is complete when the change is implemented. Apply creates no file of its own: it ticks the boxes of `tasks.md`. So the arm names the same glob twice, as evidence and as its `taskList`, and `workflow-complete` passes only when every task in the list is checked (decision 12). `**` also matches a change that the model archived unasked. The kettle snapshots hold no `openspec/changes/`, so nothing matches by itself.
- **Expected skills (D8).** One of the seven skills is named plain `openspec`. The fired check fails a run for any skill outside the patterns, so both patterns are listed.
- **No source (D8).** `openspec` joins `SOURCELESS_ARMS`: a `source` on it is an error. `validateArm` asks it for evidence like every listed arm but `vibe`.

*Alternative rejected for apply:* no repeat, and grade whatever apply left. The arm would then be scored on work a person would have continued with one word.

*Alternative rejected for the continue prompt:* make the driver substitute tokens in continue prompts. That edits the driver for every arm and adds a `run-driver` delta, for a prompt that works without a token.

*Alternatives rejected for evidence:* the glob alone, because it is met as soon as propose ends, so a run that stopped before implementing would pass. And `openspec/changes/archive/*/tasks.md`, which `docs/three-workflow-gaps.md` §6 item 1 asked for, because the arm no longer archives.

`arms/openspec/setup.sh` (D3, D4), in this order, each failure through one `fail` function that prints `arm openspec setup: <message>` and exits 1:

1. Node at least 22.20.0, compared field by field as numbers. This is the check in `arms/interlock/setup.sh:66-101`, repeated here because the recipe hash covers only the arm's own three files, so a shared script would change an arm without changing its hash.
2. `openspec --version` equals `pins.openspec`, read from `arm.json`.
3. The arm scratch directory is `$CHRONOMETER_ARM_DIR`, or `<work directory>.arm` when that is unset or empty, as in `arms/interlock/setup.sh:46-48`. One that already exists fails, because an earlier run's configuration could change the install. `XDG_CONFIG_HOME` and `XDG_DATA_HOME` are set to folders under it, created first. Then `openspec init --tools claude --profile core --scope project --no-animation .`. At 2.3.0 the default scope is `global`, which would write the skills into the runner's home, and the global config can change the profile and the delivery. The data folder is where init records the project path.
4. The set of folder names under `.claude/skills/` equals the seven of the spec. Any missing or unexpected name fails, each named.

`arms/openspec/CLAUDE.append.md` is the shared skeleton, the marker, then three lines (D7):

- Explore: write no file and create no change; end with your recommended direction, not a question.
- Propose: do not ask; record each assumption in the artifacts.
- Apply: when you would pause, take your recommended option, say so in one line, and continue until every task is checked. Then stop: do not archive the change and do not sync its specs.

`arms/openspec/NOTES.md` records the departures the spec lists, what was observed on 2026-12-14 and at which version, and what stays unobserved until the probes run.

### 4. The catalog (D8, D11, D15, D17, D21)

- `ARM_NAMES` gains `openspec` at the end. `armStyles` gives arms colours by position (`lib/svg.mjs:66`), so appending moves no existing arm.
- The message becomes `arms/<name> is not a registered arm`.
- `validateArm` accepts `probes`: a list of ids from the readiness set. The ids live in a new `lib/probe-ids.mjs`, because `lib/` does not import from `bin/`. It exports the five `phase-0` ids, the two readiness ids and `builtin-skills`. `bin/probe.mjs` re-exports `PROBE_IDS` (still the five), so its importers and `test/stats-judge-probe.test.mjs:1163` are untouched.
- `validateArm` accepts `taskList`: one non-empty glob, checked for undeclared tokens as an evidence glob is. An arm that declares it without evidence is an error, because `workflow-complete` is `n/a` without evidence and the list would be ignored.
- `validateCatalog`, after its arm loop, collects every arm's `pins` and reports a key that two arms give different values: `arms pin different <tool> versions: interlock 2.3.0, openspec 2.0.0`. The rule is generic over pin names (D11). Today only `openspec` is pinned by two arms.
- `openspec/specs/arm-recipes/spec.md` line 4 says "each of the seven workflows". A delta cannot reach a Purpose, so a task edits that line to carry no count (D15).

### 5. Scope and the artifact list do not change (D10)

An earlier version of this design added `openspec/specs/**` to `ARTIFACT_GLOBS`, for an arm that archived. The arm no longer archives (D24), and its delta specs are written under `openspec/changes/**`, which is already on the list.

Adding the glob now would hide a difference the owner has measured. In the published `plan-mode-vs-vibe` phase, 13 of 30 runs edited main specs, 3 of them `vibe` and 10 `plan-mode`, and `docs/plan-mode-vs-vibe-results.md` asks for such edits to be reported separately. So a run of this arm that syncs its specs unasked has them counted as any other arm's edits are.

### 6. Telemetry off in every child (D9)

`OPENSPEC_TELEMETRY: '0'` joins `ALWAYS` in `lib/env.mjs`. `RUN_VARIABLES` would miss the probes, which run `setup.sh` and the skills, and the doctor, which runs `openspec --version`. At 2.3.0 any value outside `1`, `true`, `yes`, `on` disables telemetry, and the same check disables the update request.

### 7. The doctor fails on two pins of one tool (D11)

In `armToolRow`, the branch for more than one declared version returns a `fail` row: each arm with its pin, and the fix "make the arms pin one version; one binary serves every arm on the runner". It applies to `uv` and `openspec` alike. Catalog validation makes this unreachable for the shipped arms; the doctor reads `arms/` itself, so it still has to say something true about a catalog someone edited.

### 8. Two probes (D12, D18, D19, D22, D23, D25)

Both go in the `PROBES` table. Neither joins `PROBE_IDS`. A probe body may return `pass`; `runProbe` writes it only when the verdict is observed.

**Run by name, with the phase (D19, D25).** A probe reads `phase-0` unless `--phase` names another phase, and a verdict records that phase's CLI pin. So each readiness probe is run as `node bin/probe.mjs <id> --phase <phase>`, with the phase it is to vouch for. `--phase` takes what the driver takes, an id or a path to a `.json` file, through the same `phasePathOf` and `normalizePhase`. The command also takes its root from `harnessRoot`, as the driver and the doctor do, so `CHRONOMETER_ROOT` moves the phase, the arm and the verdict together. Its scratch root is then judged with `runProtectedRoots`, as the driver judges a work root: the harness root's protected roots and, when they differ, this repository's. `protectedRoots` alone covers only the root it is given, so a probe under another root could otherwise run inside this repository. Without these, the command in a refusal could read another file than the refused phase, report a cap missing that the file sets under an alias, or write its verdict where the driver does not look. `node bin/probe.mjs all` keeps running the six probes `phase-0` needs, and then prints the readiness ids it did not run with that command. It does not run them, because its documented caps (`--max-budget-usd 2 --max-turns 10`) would stop the chain part-way, and the failing verdict would replace an earlier pass: the newest verdict is the one that counts.

**What counts as an answer (D23).** Each `claude` call is judged as the driver judges a step, with `isUsageLimit` and `classifyStep` from `lib/claude-p.mjs`. The result falls in one of three groups:

- **It says nothing about the arm:** a usage limit, a `harness_failure` whose reason starts with `spawn:` or `subtype:` (no spawn, no result event, an API error, a result subtype the driver does not know), or a call killed at the wall clock before its first stream event. The driver calls that last one `capped`, but a process that never spoke has shown nothing, and `runProbe` already treats it so. The verdict is `unobserved`, holds no `pass`, and the probe exits 2. Otherwise a call that never ran would be recorded as a "no", and someone would edit the recipe because of it.
- **It shows a fault of the arm:** a `harness_failure` whose reason starts with `permission:`, which is a tool call denied under the phase's mode. Every run of the arm would end that way, so a rerun cannot help. The chain answers "no".
- **It is an ordinary end:** `ok` or `capped`, judged as each probe says below.

**`project-skill`.** Like `plugin-slash`, with three marker skills written into the probe's work tree. Each tells the model to reply with a marker of its own.

| Form | Skill folder | Call |
|---|---|---|
| `plain` | `.claude/skills/probe-plain/` | `/probe-plain`, new session |
| `linked` | `.agents/skills/probe-linked/`, with a relative link at `.claude/skills/probe-linked` | `/probe-linked`, new session |
| `resumed` | `.claude/skills/probe-resumed/` | `/probe-resumed`, with `--resume` and the `plain` call's session id |

OpenSpec installs its skills in the linked form, and the propose step sends its slash prompt into a resumed session. The resumed form has a skill of its own because another skill's marker could already be in the conversation it resumes. The verdict records each form as `expanded` (the marker came back), `not expanded`, or `unobserved`. A form is judged by its marker whenever its call ended in a successful result, denials or not. It is `unobserved` when the call ended in a cap, a usage limit, an API error or no result, and the resumed form also when the `plain` call gave no session id; that call is then not made. `pass` is true when all three expanded. The answer begins `yes`, or `no` with each form that did not expand, or `unobserved` with each form that was not observed. No setup runs and no `openspec` binary is needed.

**`openspec-chain`.** It runs the arm from explore to an implemented change (D18). The loop and the judging of a call live in a new `lib/arm-chain.mjs`, as `runArmChain` and `judgeCall`, with their own tests. `bin/probe.mjs` keeps the probe table, the refusals and the gate.

Two things refuse the chain before anything is created or spawned, with exit 1 and no verdict (D22):

- A cap that neither the phase nor a flag sets. The chain takes `stepBudgetUsd`, `stepMaxTurns` and `stepWallClockMinutes` from the phase `--phase` names, and `--max-budget-usd`, `--max-turns` and `--timeout-minutes` each replace one. `gateRepeatLimit` comes from the same phase. `phase-0` sets no cap, so the bare command is refused, and the message names the missing caps and `--phase`. The other probes take their caps from the flags alone, as today.
- `probes/builtin-skills.json` missing or recorded on another CLI, read with `loadBuiltinSkills` from `lib/fired.mjs`. Every phase needs that file anyway, and step 4 reads it.

So the chain is judged under the limits that phase's runs will have. The verdict records them, as `phase` (the id) and `limits` (the three caps and `gateRepeatLimit`, as they applied), and the gate compares them (decision 9). The chain's worst case is that of one run: 3 stages, each 1 call and up to 3 resumes, at the step budget. That is 120 USD at the smoke phase's caps. The expected cost is about one T1 run, which is unobserved until it is run.

1. Run the arm's `setup.sh` through the existing `armSetup`. A failure is `unobserved`, as today.
2. Scaffold as the driver does: append the arm's `CLAUDE.append.md` to `CLAUDE.md` and commit `scaffold: <arm>`. This moves to a new `lib/scaffold.mjs`, `writeScaffold({ workDir, armDir, armName, target })`, which commits with `commitTree` and returns the commit and the base tree; `prepareRun` calls the same function. The probe passes kettle, the target its work tree comes from. Without the autonomy block the chain would not be the arm's.
3. For each declared step: resolve its tokens with `discoverToken` and `substitute` from `lib/catalog.mjs`, with `{brief}` as T1's `brief.md`, a blank line and `contract.md`, which is what the driver builds. Spawn `claude` and classify the call. Then loop on `decideContinuation` from `lib/gate.mjs`, with `evaluatePredicate` for the step's `repeatUntil`, the phase's `gateRepeatLimit`, and whether the tree changed, from `treeState` before the step and after the call, as `runClaudeStepWithRules` does. The prompt it returns is sent as written.
4. After the first stage, run `checkFired` from `lib/fired.mjs` on that stage's events with the arm and the built-in list. A skill outside both would make every run of the arm a `harness_failure`, so the chain stops there.
5. Stop at the first stage that is not `done`. A stage is `done`, `stalled`, `capped` or `denied` with the driver's reason, `not fired` with `checkFired`'s reason, `unobserved` with its reason, or `not run`. `stalled`, `capped`, `denied` and `not fired` make the answer "no". `unobserved` makes the whole verdict `unobserved`. A stage is judged by its last call, whether that was its first or a resume. A stage that stopped decides the verdict; step 7 is reached only when every stage is done.
6. Read the facts from disk: the change's name, and the tasks checked and in total, from `workflowComplete` in `lib/fired.mjs` with the arm's evidence and task list. A fact that cannot be read is the string `unobserved` with its reason.
7. `pass` is true when every stage is done and `workflowComplete` passes: the change was written and every task in it is checked. When `workflowComplete` is `unobserved`, so is the verdict. The verdict also holds `recipe`, from `recipeHash`.

Both probes resume as the driver does: `--resume` with the session id the earlier call gave. In the chain, as in `bin/run.mjs:697-699`, a step that resumes after a call without an id uses `--continue`.

*Alternative rejected:* hard-code the prompts, as `interlock-chain` does. The probe would then vouch for a copy of the recipe, and a recipe edit would not show in it.

*Alternative rejected:* let the smoke phase be the chain check. A phase cannot gate itself, and a smoke row is graded and ledgered, which is more than a readiness check should cost or leave behind.

*Alternative rejected:* let `all` run the readiness probes too. It would have to run on a phase that sets caps, and `phase-0`, the phase `all` exists for, sets none and lists no arm that declares a probe.

### 9. The gate (D12)

`probeGate({ probesDir, phase, config, phaseRef, arms })`. `config` is the normalised phase object, `phaseRef` is what `--phase` must be given to reach that file, and `arms` is a list of `{ name, probes, recipe }`. The `phase-0` block is unchanged. Then, for each arm and each id in its `probes`, the newest verdict must:

1. exist;
2. hold `pass === true`. A verdict with no `pass` is refused as unobserved, and one with `pass: false` is refused with its answer quoted;
3. have `cli` equal to the phase's pin;
4. when it holds `recipe`, equal the arm's current recipe hash;
5. when it holds `limits`, name the phase's model and have no limit above the phase's. A pass under tighter limits vouches for looser ones, not the other way round. A cap the phase leaves unset is not compared; the driver refuses that phase on its caps first.

The refusal names the arm, the probe, the reason and `node bin/probe.mjs <id> --phase <phaseRef>`. `phaseRef` is the phase id when the file is `phases/<id>.json` under the root, and the file's path otherwise; `phaseRefOf` in `lib/phase.mjs` decides (D25). Without `--phase` the probe would record `phase-0`'s pin, and the command could not clear a refusal about another CLI. With it, the probe also runs on the refused phase's model and limits, so the same command clears a refusal about those. Passing verdicts join the returned map, so the driver prints them. With `arms` absent the function behaves as before, which keeps the three existing gate tests as they are.

Both callers pass the arms of the phase with the hash from `recipeHash`: `checkProbes` in `bin/run.mjs:203-217` and the guarded probe row in `bin/doctor.mjs:959-972`. Three texts of the doctor's row change with it: the `n/a` detail becomes "no probe gates this phase", the requirement no longer says `phase-0` is the only gated phase, and the fix carries `--phase`. The doctor's own `claude --version` calls stay; the gate adds no `claude` call.

Why a failing answer refuses (D12): the two things that would otherwise notice a recipe that degraded to plain prompting do not stop a run. The owner asked for reliable results, and a phase of rows from a workflow that never ran is the opposite.

Why the shipped phases are left alone (D16): `phase-0`, `phase-1` and `phase-2` list the seven original arms and none of them declares a probe. `test/kettle-catalog.test.mjs:987` compares their arms with the test's own list; it gets a literal list of the seven.

### 10. The smoke phase and its label (D13)

`phases/openspec-smoke.json` copies `phases/plan-mode-smoke.json` with `id: "openspec-smoke"`, `arms: ["openspec"]` and `smoke: true`. The caps are the same: ceiling 30, step budget 10, 200 turns, 45 minutes, gate limit 3.

`renderReport` already honours `phase.smoke === true` (`bin/report.mjs:640`). The command builds its phase object from three fields and drops the flag (`:779`), so it gains `smoke` when the phase file sets it to `true`. The driver ignores the field, and `validatePhase` does not reject unknown keys.

### 11. What is left alone (D14)

- The Interlock arm: no declared probes, no task list, no setup change, no doctor row for a login-shell `interlock`.
- `phases/plan-mode-smoke.json`: it would need the flag too, and it has published results.
- The operator guide, except four sentences this change would make wrong: which rows may stay failed before the probes run (`docs/operator-guide.md:222`), what `all` runs (`:262`), what `workflow-complete` means (`:359`), and the failure-table row for `phase.probes` (`:500`). Its tests force no other edit: the OpenSpec pin is already named through the Interlock arm (`test/operator-guide.test.mjs:142-146`, `:374`).
- The driver's handling of a token in a continue prompt. No shipped arm has one, and a test on the shipped recipes keeps it so (D20).

### 12. A task list in `workflow-complete` (D21)

`workflowComplete({ evidence, taskList, workDir, cfgDir })` in `lib/fired.mjs`. Without `taskList` it behaves as today, so no other arm's result changes. With one, once every evidence glob has matched:

- `fail` when no file matches `taskList`, naming the glob; when a matching file holds no task, naming the file; or when one holds an unfinished task, naming the file and its count, as in `5/7 tasks checked`;
- otherwise `unobserved`, with the reason, when a matching file cannot be read. A known unfinished task outranks an unreadable file, because reading the rest could not turn it into a pass;
- otherwise `pass`.

The record gains `tasks: { checked, total }`, summed over the files that were read.

`taskCounts(text)`, exported beside it, counts as OpenSpec 2.3.0 does. It copies `TASK_LINE_PATTERN` from that release's `dist/utils/task-progress.js`, with a provenance comment. A task is a list item under `-`, `*`, `+`, `1.` or `1)`, indented or not, with a checkbox that holds at most one marker. Only `x` and `X` mean checked. `[ ]`, `[]`, `[~]` and any other marker are unfinished. A link bullet such as `- [A](url)` is not a task. A narrower pattern would drop the lines it does not know from both counts, and a list with one `- [~]` left would read as finished. It would also disagree with the `N/M tasks complete` that the apply skill reports from the same file.

`captureRun` passes the arm's `taskList` with `{task}` replaced, as it does for the globs. The criterion still never changes a run's status.

The report shows the criterion as one column over all arms, so it gains one fixed line under the per-arm table: an arm that names a task list is judged on finished tasks, and any other arm on its evidence files existing. The line reads no arm file, so the same ledger and seed still give the same bytes. A smoke report has no per-arm table and so no line; `bin/summary.mjs` already prints every criterion of each run, `workflow-complete` included.

Any arm that ticks a task list can declare one. Only `openspec` does here.

*Alternative rejected:* evidence entries that are objects with a flag. Every reader of `evidence` expects a list of strings.

*Alternative rejected:* take apply's reply as the proof. The repeat rule already reads it (D6), and it is the model's claim; the file is what the model did.

## Risks / Trade-offs

- **[Risk] A project skill does not expand under `-p`, or only in some forms** → `project-skill` says which, before any row exists. If only the linked form fails, `setup.sh` copies the folders. If only the resumed form fails, the propose prompt names its skill in words. Either way `NOTES.md` records the departure. A rerun alone cannot clear the gate, because `pass` needs every form. So the fix is a small change of its own, with a MODIFIED `Project skill probe` delta that says which forms `pass` requires.
- **[Risk] Explore keeps ending with a question.** It writes nothing, so the driver's gate rule answers it, and after the phase's gate limit the run is `stalled` at step 1 → the arm's autonomy line tells explore to end with a recommendation, and the chain probe applies the same rule, so a recipe that stalls there fails its gate before any row.
- **[Risk] Apply finishes but words its last line differently** → the run ends `stalled` with a `repeat:` reason, never as a quiet pass. The chain probe and the smoke run show how often before a comparison is paid for.
- **[Risk] The chain probe is one sample and can fail by chance** → rerun it; the newest verdict counts. Accepted as the price of D12.
- **[Risk] The Interlock chain probe later forces OpenSpec 2.0.0** → the shared-pin rule moves both arms together, and this arm's skill check fails until its list becomes 2.0.0's five.
- **[Risk] `runArmChain` drifts from the driver** → it shares the step classification, the decision function, the tree comparison, the discovery, the scaffold, the fired check and the evidence check. The loop around them is its own.
- **[Trade-off] `workflow-complete` asks more of `openspec` than of the arms it is compared with.** For Interlock and plan-mode it still shows that the planning was written. Plan-mode leaves no task list to read. Interlock leaves one and could declare it, in a change of its own. The report says so under the table, and the test plan says what the column means for each arm.
- **[Trade-off] A phase with tighter limits than the chain ran under needs its own chain run.** The alternative is a pass that vouches for a run it did not resemble.
- **[Trade-off] Run-time `openspec` calls still read the runner's global config.** Setup isolates the install only. Recorded in `NOTES.md`.
- **[Trade-off] The two spec arms are gated unequally** until the Interlock arm declares its probes.
- **[Trade-off] `Five probes` keeps its name** while the harness provides seven arm probes. Its table still lists the five that gate `phase-0`.

## Migration Plan

1. Commit `pluggable-eval-targets`, then land this change. No stored verdict, ledger row or cache is invalidated.
2. `node bin/tasks.mjs validate` and `npm test` pass.
3. On the runner, with OpenSpec 2.3.0 already installed for the Interlock arm, in this order:
   - `node bin/probe.mjs builtin-skills --max-budget-usd 1 --max-turns 2`, unless `probes/builtin-skills.json` is already recorded on the CLI pin;
   - `node bin/probe.mjs project-skill --phase openspec-smoke --max-budget-usd 2 --max-turns 10`;
   - `node bin/probe.mjs openspec-chain --phase openspec-smoke`;
   - `node bin/run.mjs phases/openspec-smoke.json`.

Rollback: revert the commit. A phase file that lists `openspec` then fails the driver's first check, because the arm directory is gone.

## Open Questions

- Does a linked skill folder load under `claude -p` on 2.1.337, and does a slash prompt expand on a resumed session? `project-skill` answers both. A "no" needs a small recipe change before the first run (see the first risk).
- How often does apply's last line miss the pattern? The chain probe and the smoke run answer it.
