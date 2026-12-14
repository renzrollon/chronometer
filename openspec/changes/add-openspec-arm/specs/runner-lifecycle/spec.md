# Spec Delta

## ADDED Requirements

### Requirement: Arms in scope agree on a tool's version
When the arms in scope pin two or more different versions of `uv` or of `openspec`, that tool's row SHALL fail. It SHALL name each arm with the version it pins and say that one binary on the runner serves every arm. This holds with a phase argument and without one.

#### Scenario: Two spec arms pin different OpenSpec versions
- **WHEN** the phase lists `interlock`, pinning `openspec` 2.3.0, and `openspec`, pinning `openspec` 2.0.0
- **THEN** the `tool.openspec` row is `fail`, names both arms and both versions, and the doctor exits 1

#### Scenario: Both spec arms on one pin are checked once
- **WHEN** the phase lists `interlock` and `openspec`, both pinning `openspec` 2.3.0
- **THEN** the `tool.openspec` row requires 2.3.0 in both environments and names both arms as needing it
