// Stream-json and transcript event helpers (spec: process-capture).
//
// `dedupeByMessageId` is the one deduplication: the stream tallies here and the transcript
// recompute in lib/transcript.mjs both read assistant messages through it (design: Process
// capture). A single assistant message is written once per content block, so counting raw
// events counts the same tool call, and the same usage, several times.

const RESULT_FIELDS = [
  'duration_ms',
  'duration_api_ms',
  'num_turns',
  'total_cost_usd',
  'usage',
  'modelUsage',
  'permission_denials',
  'subtype',
  'session_id',
  'result'
]

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * JSONL text to events. Blank lines are skipped. A line that is not JSON (a stream cut short by
 * a killed process leaves a partial last line) is skipped as well, so what was received is still read.
 */
export function parseStream(text) {
  const events = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (isObject(parsed)) events.push(parsed)
    } catch {
      // a partial or corrupt line carries no event
    }
  }
  return events
}

/** Per-field maximum of two usage objects, recursing into nested records such as `cache_creation`. */
function mergeUsage(a, b) {
  if (!isObject(a)) return b
  if (!isObject(b)) return a
  const out = { ...a }
  for (const [key, value] of Object.entries(b)) {
    if (isObject(value)) out[key] = mergeUsage(a[key], value)
    else if (typeof value === 'number' && typeof a[key] === 'number') out[key] = Math.max(a[key], value)
    else if (!(key in a)) out[key] = value
  }
  return out
}

/**
 * One assistant event per `message.id`. Content blocks are merged in order of first appearance;
 * a `tool_use` block is unique by its id and any other block by its content, so a chunk repeating
 * a block adds nothing. Usage takes the larger count per field, because a streamed message reports
 * a growing tally. Events that are not assistant messages, and assistant events with no
 * `message.id`, are not merged: the former are dropped and the latter are kept as they are.
 */
export function dedupeByMessageId(events) {
  const out = []
  const byId = new Map()
  for (const event of events) {
    if (!event || event.type !== 'assistant' || !isObject(event.message)) continue
    const id = event.message.id
    if (typeof id !== 'string' || !id) {
      out.push(event)
      continue
    }
    const content = Array.isArray(event.message.content) ? event.message.content : []
    const seen = byId.get(id)
    if (!seen) {
      const merged = {
        ...event,
        message: { ...event.message, content: [] }
      }
      const keys = new Set()
      byId.set(id, { merged, keys })
      out.push(merged)
      addBlocks(merged, keys, content)
      merged.message.usage = event.message.usage
      continue
    }
    addBlocks(seen.merged, seen.keys, content)
    seen.merged.message.usage = mergeUsage(seen.merged.message.usage, event.message.usage)
  }
  return out
}

function addBlocks(merged, keys, content) {
  for (const block of content) {
    const key =
      block && block.type === 'tool_use' && block.id ? `tool_use:${block.id}` : `block:${JSON.stringify(block)}`
    if (keys.has(key)) continue
    keys.add(key)
    merged.message.content.push(block)
  }
}

/** The first `system/init` event, or null. */
export function findInit(events) {
  return events.find(e => e && e.type === 'system' && e.subtype === 'init') ?? null
}

/**
 * Every field of the LAST result event, each as `{ status, value, reason? }`. A field the event
 * does not carry is `unobserved` with a reason and a null value, never zero.
 */
export function resultEnvelope(events) {
  let last = null
  for (const event of events) if (event && event.type === 'result') last = event
  const out = {}
  for (const field of RESULT_FIELDS) {
    if (!last) {
      out[field] = { status: 'unobserved', value: null, reason: 'the stream carried no result event' }
    } else if (last[field] === undefined || last[field] === null) {
      out[field] = { status: 'unobserved', value: null, reason: `result event carried no ${field}` }
    } else {
      out[field] = { status: 'observed', value: last[field] }
    }
  }
  return out
}

const count = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

/**
 * The five token classes of one usage record, kept separate and never summed. A class the record
 * does not report is `null` (unmeasured), not zero. When the record carries only the aggregate
 * `cache_creation_input_tokens` and no 5m/1h split, a nonzero aggregate leaves both creation
 * classes `null`, because the split decides the price; a zero aggregate is a measured zero.
 */
export function tokenClasses(usage) {
  const u = isObject(usage) ? usage : {}
  const split = isObject(u.cache_creation) ? u.cache_creation : null
  let cacheCreation5m = split ? count(split.ephemeral_5m_input_tokens) : null
  let cacheCreation1h = split ? count(split.ephemeral_1h_input_tokens) : null
  if (!split && count(u.cache_creation_input_tokens) === 0) {
    cacheCreation5m = 0
    cacheCreation1h = 0
  }
  return {
    input: count(u.input_tokens),
    output: count(u.output_tokens),
    cacheRead: count(u.cache_read_input_tokens),
    cacheCreation5m,
    cacheCreation1h
  }
}

/** Every `tool_use` block of the deduplicated assistant messages: `{ tool, input, id, parent }`. */
export function toolCalls(events) {
  const calls = []
  for (const event of dedupeByMessageId(events)) {
    for (const block of event.message.content) {
      if (block && block.type === 'tool_use') {
        calls.push({
          tool: block.name,
          input: isObject(block.input) ? block.input : {},
          id: block.id ?? null,
          parent: event.parent_tool_use_id ?? null
        })
      }
    }
  }
  return calls
}

/**
 * How `tallyStream` counts subagents, as a row records it. A row without the field was made while the
 * heartbeats of slow tool calls were counted as subagents too.
 */
export const SUBAGENTS_BASIS = 'messages'

/**
 * Tool calls by name (after deduplication), distinct subagents, and the `system/permission_denied` and
 * `system/api_retry` event counts. A subagent is a `parent_tool_use_id` that a message carries. The
 * heartbeat of a slow tool call (`tool_progress`) carries one too, the id of its own call, and is no
 * subagent.
 */
export function tallyStream(events) {
  const tools = {}
  for (const call of toolCalls(events)) tools[call.tool] = (tools[call.tool] ?? 0) + 1
  const parents = new Set()
  let permissionDenied = 0
  let apiRetry = 0
  for (const event of events) {
    if (!event) continue
    if (event.parent_tool_use_id && event.type !== 'tool_progress') parents.add(event.parent_tool_use_id)
    if (event.type === 'system' && event.subtype === 'permission_denied') permissionDenied += 1
    if (event.type === 'system' && event.subtype === 'api_retry') apiRetry += 1
  }
  return { tools, subagents: parents.size, permissionDenied, apiRetry }
}

/**
 * The envelope cost figure over a run's steps: the sum, over resume chains, of each chain's last
 * `total_cost_usd`, because a resumed result already totals the conversation. A `claude` step
 * with resume `none` starts a chain; a step that resumes or continues extends the current one;
 * a shell step has no envelope and is skipped. A chain whose last step reported no cost is
 * counted in `unobservedChains` and adds nothing, and the figure says so in `reason`.
 *
 * @param {{ kind: string, resume?: string, costUsd?: number|null }[]} steps
 */
export function envelopeFigure(steps) {
  const chains = []
  for (const step of steps) {
    if (!step || step.kind !== 'claude') continue
    const cost = typeof step.costUsd === 'number' && Number.isFinite(step.costUsd) ? step.costUsd : null
    if (step.resume === 'none' || chains.length === 0) chains.push({ last: cost })
    else chains[chains.length - 1].last = cost
  }
  const observed = chains.filter(c => c.last !== null)
  const unobservedChains = chains.length - observed.length
  if (chains.length === 0) {
    return { usd: null, chains: 0, unobservedChains: 0, reason: 'no claude step reported an envelope' }
  }
  return {
    usd: observed.reduce((sum, c) => sum + c.last, 0),
    chains: chains.length,
    unobservedChains,
    reason: unobservedChains ? `${unobservedChains} chain(s) ended on a step with no total_cost_usd` : null
  }
}

/**
 * What the run's session said back: the last step's final text, every question the gate rule
 * answered verbatim with its step index, and the two counts.
 *
 * @param {{ finalResult?: string, resumes?: { step: number, rule: string, question?: string }[] }} o
 */
export function sessionFeedback({ finalResult = null, resumes = [] } = {}) {
  const gates = resumes.filter(r => r.rule === 'gate')
  return {
    finalResult,
    gateQuestions: gates.map(r => ({ step: r.step, question: r.question })),
    gateHits: gates.length,
    repeats: resumes.filter(r => r.rule === 'repeat').length
  }
}
