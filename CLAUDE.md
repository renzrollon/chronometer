# chronometer

Workflow eval harness. Rules for every change:

- Zero dependencies. Node standard library only, at the `package.json` `engines.node` floor (>= 22.13). The setups of the interlock and openspec arms need Node >= 22.20.0 for OpenSpec 2.3.0; that is those arms' floor, not the harness's. `graders/eslint.config.mjs` loads three pinned lint packages inside the eslint program on the runner, and nothing the harness runs imports them (accepted on the owner's instruction of 2026-12-18 to take the recommended answer).
- All source is `.mjs` (ES modules). One exception: `setup.sh` at the root, in POSIX `sh`, the bootstrap that installs Node before any `.mjs` can run (confirmed by the owner on 2026-12-18).
- Code copied from another project carries a provenance comment, e.g. `// Copied from interlock v1.7.0 (eff18b6) <path> <function>`.
- Every criterion value carries a reason. Record `unobserved` rather than guess.
- No target source is tracked in this repository. Snapshots, hidden tests, oracle files and dependencies live under `.cache/` and are never committed. The targets' source and hidden tests ship as bundles in the private repository `renzrollon/chronometer-targets`, and the setup fetches them from there; everything else a run needs is tracked here (owner's instruction of 2026-12-21).
- kettle and `chronometer-targets` are the only repositories of the owner's named here, besides this one. No other repository of the owner's is named in a tracked file, a path, a branch or a commit message. A private target ships under a codename (`griddle`); a repository that is only cited is described by its role ("the owner's work repository").
