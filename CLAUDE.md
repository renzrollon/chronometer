# chronometer

Workflow eval harness. Rules for every change:

- Zero dependencies. Node standard library only, at the `package.json` `engines.node` floor (>= 22.13). The setups of the interlock and openspec arms need Node >= 22.20.0 for OpenSpec 2.3.0; that is those arms' floor, not the harness's.
- All source is `.mjs` (ES modules).
- Code copied from another project carries a provenance comment, e.g. `// Copied from interlock v1.7.0 (eff18b6) <path> <function>`.
- Every criterion value carries a reason. Record `unobserved` rather than guess.
- No target source is tracked in this repository. Snapshots, hidden tests, oracle files and dependencies live under `.cache/` and are never committed.
