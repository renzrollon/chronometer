# Design

## Context

See `proposal.md` for why. The brief is `docs/three-workflow-gaps.md` (§3 D, §4, §6), written on 2026-12-10 against `088ce1c` plus the tree that is now `631f272`. It was not yet tracked when this design was written, so it lands unedited in this change's commit, and every citation of it resolves for a reader of the repository. Facts this design rests on:

- **The pins live in few places.** The Interlock source is in `arms/interlock/arm.json` and again in `PINNED_SOURCES` (lib/catalog.mjs:41-47), which `validateArm` compares it with (lib/catalog.mjs:176-187). `test/kettle-catalog.test.mjs:484-490` holds a third copy on purpose. The CLI pin is `cli` in each of the five files under `phases/`.
- **A phase's CLI pin is already enforced everywhere it matters.** The driver, the probes, the judge and the doctor all read `phase.cli` (bin/run.mjs:337, bin/probe.mjs:424, bin/judge.mjs:536, bin/doctor.mjs:844-852), and the built-in skill baseline is refused when it was recorded on another CLI (bin/probe.mjs:490-497). Moving the pin needs no code change.
- **The guide cannot drift.** `test/operator-guide.test.mjs:128-146` reads every phase's `cli` and every `pins.*` of every arm, and fails on each one `docs/operator-guide.md` does not name.
- **The driver puts one clone directory on `PATH`.** `runChildEnv` prepends `<clone>/<load.pathPrepend>` for every child of the run (bin/run.mjs:470-487). Nothing checks that the directory exists, and no test covers the prepend.
- **Only a shell step is sure to keep that order.** A shell step runs as `/bin/sh -c <command>` with that `PATH` untouched (lib/claude-p.mjs:284-295). A `claude` step starts through a login shell, whose profile can put other directories ahead (lib/env.mjs:64-74).
- **A marker is matched against assistant turns.** `markerSeen` reads the text and tool-use blocks of the first five assistant messages (lib/fired.mjs:46-58). Hook output is not among them, and the driver does not pass `--include-hook-events` (docs/workflow-test-plan.md:195-197).
- **One unpriced model makes the whole run's cost `unobserved`.** `costFigures` returns `usd: null` when any model in the transcripts could not be priced (bin/run.mjs:1048-1050). Interlock v1.24.0 asks for `haiku` in every run, for its control-plane pings and its low-tier lanes (its lib/run.mjs:1416 and 2791, lib/waves.mjs:150).
- **The recompute already works per request.** It deduplicates by `message.id` and reads one `usage` per message (lib/transcript.mjs:111-131), and one message is one API request.
- **Interlock v1.24.0, read from its release.** Its `package.json` `bin` field puts all four of its CLIs under `cli/`: `interlock`, `interlock-graph`, `interlock-run` and `interlock-ship-acp`. The arm's steps call `interlock-run`. It accepts any OpenSpec from 1.8.0 up, with no upper bound (`OPENSPEC_MIN_VERSION`, lib/doctor.mjs), and the one version it tests and provisions is 2.0.0 (lib/openspec-pin.mjs). Its price table is unchanged since v1.7.0.

## Goals / Non-Goals

**Goals:**
- The catalog validates, and the suite passes, with every pin at the release this change names.
- A wrong Interlock path, a wrong OpenSpec version, or a Node on setup's `PATH` older than the one that OpenSpec version declares stops at setup with a named reason, never part-way through a paid run. An older Node that only a login profile puts first is a remaining risk (Risks).
- A run that uses Opus 5.5, Sonnet 5.5 and Haiku 5.5 gets an observed list-price cost.

**Non-Goals:**
- Proving that Interlock v1.24.0 runs on these pins. That needs a probe on the runner (a later change).
- Any change to the driver, the doctor or the report.
- Re-copying other Interlock helpers. The provenance comments in `lib/` and `judge/dimensions/` name where code came from. They are not pins and stay as they are.

## Decisions

### Scope

- **D7, one change or several:** the brief describes one change, but it touches at least ten of the thirteen capabilities, and `interlock limits` allows eight per change and 32 tasks. It is split into five changes in landing order: `current-release-pins` (this one), `add-openspec-arm`, `workflow-probes`, `pairwise-and-stage-report`, `three-workflow-phases-and-guide`. Pins come first because every later change names them.
- **D6, where to run:** the other laptop, as the brief recommends. Nothing in this change depends on it.

### Interlock recipe

- **D1, release:** v1.24.0, the release the owner uses today.
- **D8, form of the pin:** the commit id `f7b29006eebaca82cd9e694186deef3be1562854`, not the tag object `f7cdbeb5c4632c9991b786aae38d71f54e0b78cc`. The arm-recipes spec asks for a commit SHA, and the old pin was a tag object only by accident. `setup.sh` peels either form, so only its comment changes. Both ids were read from a local clone of the release: the tag `v1.24.0` peels to that commit.
- **D10, binaries:** `load.pathPrepend` becomes `cli`. `setup.sh` also reads that field. It fails by name when the field is empty, and fails unless `<clone>/<pathPrepend>/interlock-run` is a regular file that is executable, naming the path. An empty field would otherwise test the clone root, and a directory passes an executable test alone. The check runs after the pin check and before the Node and OpenSpec checks (D22).
  - *Alternative rejected:* trust the path. A wrong path does not fail. The shell step then finds the runner's own `interlock-run`, of another release, and the row measures the wrong tool.
- **D9, marker:** `bootstrapMarker` becomes `null`. `expectedPlugins: ["interlock"]` and `expectedSkills: ["interlock:*"]` stay and are what prove the load.
  - *Alternative rejected:* read hook events. That is a driver change for one arm, and the plugin list already answers the question.
- **D2, OpenSpec version:** `pins.openspec` becomes `2.3.0`, the latest release on npm on 2026-12-10. The brief's rule is one version for both spec arms: 2.3.0 if Interlock v1.24.0 runs on it, otherwise the newest it supports. Interlock's own floor admits 2.3.0, and its tested version is 2.0.0. If the `interlock-chain` probe fails on 2.3.0, the fallback is 2.0.0 for both arms, under a new recipe hash, with the setup's Node floor lowered to 22.12.0 (D22).
- **D22, Node for OpenSpec 2.3.0:** OpenSpec 2.3.0 declares Node 22.20.0 or newer, where 2.0.0 declared 22.12.0. Whether 2.3.0 runs on an older Node is `unobserved`: `engines` is advisory, so `openspec --version` may still print 2.3.0 there and pass both the doctor and the version check, then fail part-way through a paid run.
  - The interlock arm's `setup.sh` therefore fails unless `node --version` is at least 22.20.0, naming the version it found and the floor. The check runs after the binary check (D10) and before `openspec` is first run, so an old Node is reported as itself, not as an unreadable OpenSpec version.
  - The check sees the Node on the `PATH` the driver hands setup. A `claude` step starts through a login shell whose profile can put another Node first (lib/env.mjs:64-74), and that case is a remaining risk (Risks).
  - The floor is one variable in `setup.sh` beside the OpenSpec check. Its comment names its source, `@fission-ai/openspec@2.3.0` `engines.node`, and says that the D2 fallback lowers it to 22.12.0. It is not a `pins.*` entry, because a pin is an exact version the doctor compares, and this is a floor.
  - The harness floor in `package.json` stays `>=22.13`: it is what the harness's own code and eslint need, and a phase of `vibe` and `plan-mode` needs no OpenSpec. The guide already installs Node 22.20.0. The guide and the README say that the OpenSpec pin needs it, and that interlock setup refuses an older Node.
  - *Alternative rejected:* raise `engines.node` to `>=22.20`. It would refuse runners that can run every phase without a spec arm.
  - *Alternative rejected:* rely on the doctor's `tool.openspec` row. That row only compares the version `openspec` prints, which an older Node may still print correctly.
- **D4, host:** the arm stays lean and headless: `interlock-run {change} --host claude`. No `--strict`.
- **D5, archive:** the arm does not archive. Its three steps do not change.
- **D12, steps at v1.24.0:** unchanged. The release's first-hour guide is still spec, read, ship, and `interlock-run --help` still lists the `claude` host.
- **D11, test profile:** unchanged. v1.24.0 still reads profile version 1, takes `unit.command`, and treats `e2e: null` as not enabled (its lib/verify.mjs:260-261, 394).
- **D19, other arms' scripts:** four other `setup.sh` files carry a comment that names Interlock's v1.7.0 pin. They are not edited. A recipe file edit changes that arm's hash, and those arms are out of scope.

### Claude Code

- **D3, CLI pin:** `2.1.337` in all five phase files, the latest release on npm on 2026-12-10.
- **D18, which `2.1.307` literals change:** only the two assertions on shipped phase files (test/kettle-catalog.test.mjs:831 and 843). Every other occurrence in `test/` is a fixture value that only has to agree with itself, and stays.
- **D20, spec examples:** `run-isolation` and `runner-lifecycle` each have a scenario that says "the phase pins CLI `2.1.307`". Those are examples of a mismatch, not pins, and are left alone.

### Price table

- **D16, id:** `anthropic-list-2026-12`. The table's own rule is that a changed figure takes a new id (lib/prices.mjs:22-26).
- **D13, which models:** `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-4-5` (kept) and `claude-haiku-5-5` (new). Phases pin Opus 5.5 as the session model. Interlock's lanes ask for `haiku`, `sonnet` and `opus`, and the reference bundled with Claude Code 2.1.337 maps `haiku` to `claude-haiku-5-5`. The `sonnet` and `opus` mappings were not read from that reference. That they name `claude-sonnet-5-5` and `claude-opus-5-5` is `unobserved`, and the CLI installed on the authoring machine on 2026-12-11 is 2.1.341, not the pin, so it cannot answer for 2.1.337. The smoke phase shows the resolved ids before the comparison phase spends anything (Risks). No arm or phase names Fable, so it is not added. Which ids the CLI really resolves is `unobserved` until a run. A model outside the table is named in the row, as today.
  - The table's promised coverage is exactly that set: the session model of every shipped phase, and the model each of `haiku`, `sonnet` and `opus` names in the reference bundled with the pinned CLI. The models the mattpocock, pstack, superpowers and spec-kit recipes may ask for were not surveyed. Those arms are out of scope by the brief, and the coverage requirement does not promise them.
- **D14, Sonnet 5.5 cache reads:** the multiplier becomes 0.05. The published list prices a Sonnet 5.5 cache hit at $0.10 per million tokens against a $2 input rate. The table copied in October has 0.1, which doubles the cost of every Sonnet cache read.
- **D15, Haiku 5.5 tiers:** the published list prices Haiku 5.5 per request by prompt length. Up to 100,000 prompt tokens: $0.10 input, $0.50 output. Over that: $0.50 and $2.50. The cache multipliers are the same in both tiers (read 0.1, write 1.25 and 2). A request's prompt length counts input, cache-read and cache-write tokens together.
  - The table entry gains an optional long-prompt part: the threshold and the two rates that replace `input` and `output` above it.
  - `recomputeTranscripts` keeps two tallies for such a model, by each message's own prompt length. It prices each tally with the copied `priceUsage`, handing it a table whose entry for that model holds that tier's rates. The model's `usd` is the sum, and its `tokens` stay one total per class.
  - A message with exactly 100,000 prompt tokens takes the lower tier.
  - A model with an unmeasured input class is already `unobserved` for the whole model. That does not change.
  - *Alternative rejected:* one flat rate. The lower rate undercounts long prompts by a factor of five, and the higher rate overcounts short ones by the same factor.
  - *Alternative rejected:* leave Haiku 5.5 unpriced. Every Interlock run would then have an `unobserved` cost, and cost is where the brief expects the arms to differ.
- **D21, ceiling rates:** `highestRates` takes the dearest rate over every entry and every long-prompt part, so an unlisted model is still never undercounted.
- **D23, which costs name the table id:** an observed cost names the id in its reason, as it already does (bin/run.mjs:1051). A cost that is `unobserved` because some model could not be priced keeps its partial `pricedUsd` and today's reason (bin/run.mjs:1049). That reason names the id when the table lacks a model, because `priceUsage`'s own reason starts with it (lib/prices.mjs:147), and does not when a token class went unmeasured. Making the second case name it is a driver change, which this change does not make (Non-Goals). An unobserved cost is never scored, so no scored figure goes without its id.
- **Provenance.** `priceUsage`, `unmeasuredField` and `isCount` stay as copied. The header of `lib/prices.mjs` says the table was copied from Interlock v1.7.0 and revised here on 2026-12-10 against the published list. The comment on `cacheMultipliers.read`, which names each model's read multiplier, is updated to the new figures. The tier handling is local code in `lib/transcript.mjs`.

### The judge

- **D17, rubric:** the dimension briefs under `judge/dimensions/` stay the copies made at Interlock v1.7.0. Re-copying them changes the judge for every arm, which is its own decision and is not in the brief.

### Published prices used

Read from `https://platform.claude.com/docs/en/about-claude/pricing` on 2026-12-10, in US dollars per million tokens:

| Model | Input | Output | Cache read | Cache write, 5 min | Cache write, 1 h |
|---|---|---|---|---|---|
| `claude-opus-5-5` | 4 | 20 | 0.05 × input | 1.25 × input | 2 × input |
| `claude-sonnet-5-5` | 2 | 10 | 0.05 × input | 1.25 × input | 2 × input |
| `claude-haiku-5-5`, prompt up to 100,000 tokens | 0.10 | 0.50 | 0.1 × input | 1.25 × input | 2 × input |
| `claude-haiku-5-5`, prompt over 100,000 tokens | 0.50 | 2.50 | 0.1 × input | 1.25 × input | 2 × input |
| `claude-haiku-4-5` | 1 | 5 | 0.1 × input | 1.25 × input | 2 × input |

## Risks / Trade-offs

- **[Interlock v1.24.0 may not complete on OpenSpec 2.3.0 or Claude Code 2.1.337]** → Unobserved until the `interlock-chain` probe runs. The fallback in D2 is a small recipe edit (the OpenSpec pin, and the Node floor beside the check in `setup.sh`), and no row exists that it would invalidate.
- **[A login profile can put another `interlock` ahead of the clone's for `claude` steps]** → A runner built from the guide has no Interlock of its own, so nothing shadows the clone. The shell step, where `interlock-run` does the implementing, is not affected. A doctor row that fails when the login shell resolves an `interlock` is proposed for `add-openspec-arm`, which already changes the doctor.
- **[A runner on Node 22.13 to 22.19 may not run OpenSpec 2.3.0]** → Whether it does is `unobserved`. The interlock arm's setup refuses a Node below 22.20.0 on its `PATH` by name (D22), so such a runner stops at setup before any paid step. The doctor is unchanged: its `tool.openspec` row compares only the version `openspec` prints. The guide names the Node version the pin needs.
- **[A login profile can put an older Node ahead for `claude` steps]** → `/interlock:spec` runs `openspec` inside a `claude` step, which starts through a login shell (lib/env.mjs:64-74). Setup checks only the Node on the driver's `PATH`, and the doctor's `tool.node` row checks only the harness floor, 22.13, in the login shell. A runner whose profile puts Node 22.13 to 22.19 first therefore passes both, and may fail part-way through a run. A runner built from the guide installs Node 22.20.0. The doctor row proposed for `add-openspec-arm` should check the OpenSpec pin's Node floor in both environments, as the proposed `interlock` shadowing row above would for the CLI. The brief does not list that row, so `tasks.md` "Workflow follow-up" carries it to that change.
- **[The four other plugin arms were pinned in October and may not load on Claude Code 2.1.337]** → Out of scope by the brief. `phase-0` exists to show it, and the fired check names a plugin that failed to load.
- **[The CLI may resolve `haiku`, `sonnet` or `opus` to an id the table lacks]** → The row names the model and the cost is `unobserved`, never guessed. The smoke phase shows it before the comparison phase spends anything.
- **[The price table now differs from Interlock's]** → Stated in the file header with the date and the source. The id differs too, so no figure can be read under the wrong list.
- **[A list price changes later]** → The id rule already covers it: a new id, never an edit under this one.
- **[The recipe hash of `interlock` changes]** → Intended. No ledger row exists, so the freeze rule refuses nothing.

## Migration Plan

Nothing is deployed. On a runner that was already set up: install `@anthropic-ai/claude-code@2.1.337` and `@fission-ai/openspec@2.3.0`, make sure `node --version` is 22.20.0 or newer, rerun `node bin/probe.mjs builtin-skills`, then `node bin/doctor.mjs`.

Rollback has two halves:
- **Repository:** `git revert` of the one commit.
- **Runner:** a runner that followed the migration holds Claude Code 2.1.337, OpenSpec 2.3.0, and a built-in skill baseline recorded on 2.1.337, and the driver and the doctor refuse the reverted 2.1.307 pin until it matches again. Reinstall `@anthropic-ai/claude-code@2.1.307` and `@fission-ai/openspec@1.15.0`, then rerun `node bin/probe.mjs builtin-skills` and `node bin/doctor.mjs`. Node needs no change: 22.20.0 meets every older floor.
