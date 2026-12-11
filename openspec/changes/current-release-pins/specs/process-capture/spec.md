# Spec Delta

## MODIFIED Requirements

### Requirement: Transcript recompute
The harness SHALL recompute tokens and list-price cost per model from the run's transcript JSONL files, including `subagents/agent-*.jsonl`, deduplicating `message.usage` by `message.id`. This recompute SHALL be the run's scored cost and token figures. One rule covers shell steps, resumed sessions and subagents.

A model whose list price depends on a request's prompt length SHALL be priced per message. Each deduplicated message is priced at the tier its own prompt length selects. A message's prompt length is its input, cache-read and cache-creation tokens together. The model's token figures stay one total per token class.

The harness SHALL also compute an envelope figure and report the gap between it and the recompute. The envelope figure is the sum, over resume chains, of each chain's last `total_cost_usd`, because a resumed result already totals the conversation:
- a step that resumes or continues extends the previous step's chain;
- a step with resume `none` starts a new chain;
- shell steps have no envelope and add nothing.

#### Scenario: Gap is recorded, not hidden
- **WHEN** recomputed cost is $3.10 and the envelope reports $3.25
- **THEN** both values are stored, and the gap is reported as $0.15 with the reason "envelope includes calls absent from transcripts"

#### Scenario: Unknown model price is unobserved
- **WHEN** a transcript names a model absent from the price table
- **THEN** recomputed cost for that model is `unobserved` with the model name, and the other models are still priced

#### Scenario: A resume chain counts once in the envelope figure
- **WHEN** a run's three chained steps report envelopes of $1.00, $2.50 and $4.00
- **THEN** the envelope figure for that chain is $4.00

#### Scenario: A model priced by prompt length is priced per request
- **WHEN** a run's transcripts hold two `claude-haiku-5-5` messages, one whose prompt is 100,000 tokens and one whose prompt is 100,001 tokens
- **THEN** the first is priced at the rates for prompts up to 100,000 tokens, the second at the rates for longer prompts, and the model's cost is the sum of the two

#### Scenario: A long prompt made mostly of cache reads still takes the higher tier
- **WHEN** a `claude-haiku-5-5` message has 2,000 input tokens and 150,000 cache-read tokens
- **THEN** every token class of that message is priced at the rates for prompts over 100,000 tokens

### Requirement: Proof the arm fired
A run SHALL be a harness failure unless its first step's `system/init` meets three conditions:
- it lists every plugin the arm declares;
- every skill it lists is either a built-in skill of the pinned CLI (as recorded by the built-in skill baseline probe) or matches one of the arm's declared skill patterns;
- the arm's bootstrap marker, when the arm declares one, appears within the first five assistant turns.

The bootstrap marker is:
- `superpowers`: the injected bootstrap skill;
- `pstack`: a `Read` of its `SKILL.md`;
- other arms, `interlock` included: none.

A marker is matched against assistant turns only. A line that a hook prints, such as Interlock's preflight line, never reaches an assistant turn, so it SHALL NOT be declared as a marker.

#### Scenario: Plugin failed to load
- **WHEN** an arm declares plugin `superpowers` and `system/init.plugins` omits it or `plugin_errors` names it
- **THEN** the run is recorded as `harness_failure` with reason `arm did not fire: superpowers missing`

#### Scenario: Unexpected skill fails isolation
- **WHEN** `system/init.skills` contains a skill that is neither built in nor declared by the arm
- **THEN** the run is recorded as `harness_failure` and the extra skill names are listed

#### Scenario: Interlock is proved by its plugin, not by a hook line
- **WHEN** the interlock arm's first step lists plugin `interlock` in `system/init.plugins`, lists only built-in and `interlock:*` skills, and no assistant turn carries the preflight line
- **THEN** the proof that the arm fired passes

## ADDED Requirements

### Requirement: Price table identity and coverage
The price table SHALL carry an id naming the published list it was read from. A change to any figure SHALL take a new id, and each observed cost SHALL name in its reason the id it was priced under. The table SHALL price the session model of every shipped phase, and the model each of the aliases `haiku`, `sonnet` and `opus` names in the model reference bundled with the pinned CLI. A model outside the table stays `unobserved`, with its name.

#### Scenario: The pinned models are priced
- **WHEN** the shipped phases pin `claude-opus-5-5`, and the interlock arm at v1.24.0 asks for its lanes by the names `haiku`, `sonnet` and `opus`
- **THEN** the table prices `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`

#### Scenario: A cache read is priced at the model's own multiplier
- **WHEN** a `claude-sonnet-5-5` message reads 1,000,000 tokens from the cache
- **THEN** the read costs 0.05 times that model's input rate, which is $0.10

#### Scenario: The cost reason names the table
- **WHEN** a run's cost is observed under the table revised in this change
- **THEN** its reason names the id `anthropic-list-2026-12`
