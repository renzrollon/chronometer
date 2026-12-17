# Spec Delta

## MODIFIED Requirements

### Requirement: Proof the arm fired
A run SHALL be a harness failure unless its first step's `system/init` meets three conditions:
- it lists every plugin the arm declares;
- every skill it lists is either a built-in skill of the pinned CLI (as recorded by the built-in skill baseline probe) or matches one of the arm's declared skill patterns;
- the arm's bootstrap marker, when the arm declares one, appears within the first five assistant turns.

The bootstrap marker is:
- `pstack`: a `Read` of its `SKILL.md`;
- other arms, `interlock` and `superpowers` included: none.

A marker is matched against assistant turns only. A line that a hook prints, such as Interlock's preflight line, never reaches an assistant turn, so it SHALL NOT be declared as a marker. Superpowers' SessionStart hook hands its bootstrap text to the context and says that the skill is already loaded, so no assistant turn has to call it, and the arm is proved by its plugin.

#### Scenario: Plugin failed to load
- **WHEN** an arm declares plugin `superpowers` and `system/init.plugins` omits it or `plugin_errors` names it
- **THEN** the run is recorded as `harness_failure` with reason `arm did not fire: superpowers missing`

#### Scenario: Unexpected skill fails isolation
- **WHEN** `system/init.skills` contains a skill that is neither built in nor declared by the arm
- **THEN** the run is recorded as `harness_failure` and the extra skill names are listed

#### Scenario: Interlock is proved by its plugin, not by a hook line
- **WHEN** the interlock arm's first step lists plugin `interlock` in `system/init.plugins`, lists only built-in and `interlock:*` skills, and no assistant turn carries the preflight line
- **THEN** the proof that the arm fired passes
