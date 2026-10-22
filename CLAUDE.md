# chronometer

Workflow eval harness. Rules for every change:

- Zero dependencies. Node >= 22 standard library only.
- All source is `.mjs` (ES modules).
- Code copied from another project carries a provenance comment, e.g. `// Copied from interlock v1.7.0 (eff18b6) <path> <function>`.
- Every criterion value carries a reason. Record `unobserved` rather than guess.
- No kettle source is tracked in this repository. It lives under `.cache/` and is never committed.
