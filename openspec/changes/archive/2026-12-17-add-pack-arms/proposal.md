# Proposal

## Why

The owner wants GitHub spec-kit, superpowers and mattpocock's skills in the comparison, if they can work at all. All three already have a recipe in `arms/`, but none has ever run, and reading each one against its pinned source shows that none would work as shipped. On superpowers the fired check could never pass, spec-kit's task list could never complete, and mattpocock waits for a file its skill may not write and then asks for worktrees that the harness forbids.

All three are feasible at source level: each fault has a fix that stays inside the pack's own documented flow, and each pack's install was run on 2026-12-16 and exits 0. Whether each chain reaches an implemented change on a real model is not known. This change makes a probe answer that, before any phase spends money.

## What Changes

**Recipes** (the pins stay as they are)

- `spec-kit`: the implement step repeats until every task is checked, and the task list decides `workflow-complete`. Setup rewrites the one legend line in the pack's task template that reads as a task nobody can tick, and the constitution it writes names the task's own target instead of kettle.
- `superpowers`: the bootstrap marker goes. The first step calls the brainstorming skill by name and repeats until the plan exists. The second implements the approved plan and repeats until the finishing skill reports that it kept the branch. Three steps become two.
- `mattpocock`: the interview ends on an agreed closing line instead of on `GLOSSARY.md`. The last step is the pack's `implement` command on the spec's tickets, in place, instead of `implement-spec`, which needs a worktree per ticket. The tracker document that setup writes says how a ticket is closed, so a finished ticket can be seen.
- All three name their stages, say whether they commit, and declare the readiness probes that gate them.

**Probes**

- Three chain probes, `spec-kit-chain`, `superpowers-chain` and `mattpocock-chain`, each run the arm's own steps on T1 under a phase's caps, as `openspec-chain` does. The guide runs them at 10 USD, 200 turns and 45 minutes a call, below the smoke phase's caps.
- A chain probe checks that the arm's plugin loaded after its first call, so a failed load is named at once and is not mistaken for an arm that cannot finish.
- For an arm with no task list, a chain passes only when source files changed. A written plan is not enough.
- One more probe, `plugin-slash-user-only`, shows whether a plugin skill that only a user may call expands under `-p`, in a new session and in a resumed one. Every mattpocock step is one, and two of them resume.
- **BREAKING** for the operator: `phase-0`, `phase-1` and `phase-2` list these three arms, so they now wait for the new probes too.

**Phases**

- `phases/packs-smoke.json`: the three arms on T1 and `griddle-1`, one run each (6 runs), `smoke: true`.
- `phases/packs.json`: `vibe` and the three arms on the four tasks of `three-way`, one run each (16 runs), with the caps and pins of `three-way`.
- `three-way` and its published results are not touched.
- An arm whose chain probe answers "no" is removed from both phase files before they have a row. That is how "only if feasible" is enforced, and the phases' spec and tests allow it. An arm that passes its probe and then fails in the smoke phase is taken out of `packs` alone, or fixed and smoked again in a phase file of its own.

**Guide**

- The operator guide gains a section for the packs comparison, and gets back two sentences in the three-way section that two tests on `main` already fail for.
- The test plan and the README stop counting four readiness probes, and the passages on each pack's probes describe them as they now are.

**Not in this change**

- Running any probe, phase or judge, and any result in the README.
- `pstack`, which stays dormant. The four arms of `three-way` keep their recipes.
- Newer releases of the three packs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arm-recipes`: the recipe facts of the three arms; their stages, commit declarations and readiness probes; spec-kit's setup; mattpocock's ticket closing; what counts as a complete workflow for each; and an arm-specific line may state a departure that `NOTES.md` names.
- `phase-zero-probes`: the three chain probes, when a chain checks that its arm fired, the user-only slash probe in both forms, how a chain is judged for an arm without a task list, and the list of readiness probes that `all` leaves out.
- `process-capture`: superpowers declares no bootstrap marker.
- `eval-report`: the two shipped packs phases, and the three-way phases described as they are shipped.
- `operator-guide`: the packs comparison from an existing runner, with the probes' worst-case cost and what to do for each answer and for a failed smoke run.

## Impact

- **Recipes:** `arms/spec-kit/`, `arms/superpowers/`, `arms/mattpocock/` (each recipe hash changes; no ledger row holds an old one).
- **Code:** `lib/probe-ids.mjs`, `lib/arm-chain.mjs`, `bin/probe.mjs`.
- **Living specs corrected:** `process-capture` "Proof the arm fired", `arm-recipes` "Shared autonomy block" and `eval-report` "Three-way phases are shipped" (removed, and added again as "Three-way phases as shipped"), which this change would otherwise contradict.
- **Phases:** two new files.
- **Docs:** `docs/operator-guide.md`, `docs/workflow-test-plan.md`, `docs/eli5.md`, `README.md`, `CHANGELOG.md`.
- **Runner:** needs `uv` 0.12.24 for spec-kit, and `github.com`, `pypi.org` and `files.pythonhosted.org` during setup. The guide already installs and lists them.
- **Cost, for the owner to start:** unmeasured. Each chain probe is expected to cost about one T1 run; at the caps the guide gives them, the worst cases are 200 USD (spec-kit), 110 USD (superpowers) and 160 USD (mattpocock), and no phase ceiling bounds a probe. `packs-smoke` is capped at 240 USD and `packs` at 600 USD.
