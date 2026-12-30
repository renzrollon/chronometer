// Pins the process-capture libraries (spec: process-capture).
//
// Written before the code (task 1.1). It fixes these module surfaces, which
// tasks 2.4 and 2.2 must provide:
//
//   lib/stream.mjs
//     parseStream(text)            JSONL text -> event[]
//     dedupeByMessageId(events)    one assistant event per message.id, content
//                                  blocks merged and unique by tool_use id
//     findInit(events)             the first system/init event, or null
//     resultEnvelope(events)       { <field>: { status, value, reason? } } from
//                                  the LAST result event
//     tokenClasses(usage)          { input, output, cacheRead, cacheCreation5m,
//                                    cacheCreation1h } and nothing else
//     tallyStream(events)          { tools, subagents, permissionDenied, apiRetry }
//     envelopeFigure(steps)        { usd, chains } over resume chains
//     sessionFeedback({ finalResult, resumes })
//   lib/transcript.mjs
//     recomputeTranscripts(cfgDir, { prices }) -> { files, perModel, scoredUsd,
//                                    ceilingUsd, unobserved, reason }
//     reconcileCost({ recomputeUsd, envelopeUsd }) -> { gapUsd, reason, ... }
//     lastAssistantMessages(cfgDir, { sinceMs }) -> [{ file, event }]
//   lib/shell.mjs
//     shell(command, { cwd, env, timeoutMs }): the timeout contract the
//     graders and the run driver's callers rely on
//
// Prices are injected so the arithmetic here does not move with the real table.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync, writeFileSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import {
  parseStream,
  dedupeByMessageId,
  findInit,
  resultEnvelope,
  tokenClasses,
  tallyStream,
  envelopeFigure,
  sessionFeedback
} from '../lib/stream.mjs'
import { lastAssistantMessages, recomputeTranscripts, reconcileCost } from '../lib/transcript.mjs'
import { shell } from '../lib/shell.mjs'
import { MODEL_PRICES, priceUsage } from '../lib/prices.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const STREAMS = join(HERE, 'fixtures', 'stream')
const TRANSCRIPTS = join(HERE, 'fixtures', 'transcripts')

const loadStream = name => parseStream(readFileSync(join(STREAMS, name), 'utf8'))

const close = (actual, expected, label = '') =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label} expected ${expected}, got ${actual}`)

// m-b is the dearest model on every rate, so "the table's highest rates" is
// unambiguous whichever way an implementation reads it.
const PRICES = {
  id: 'test-list',
  perMillionTokens: {
    'm-a': { input: 2, output: 10 },
    'm-b': { input: 4, output: 20 }
  },
  cacheMultipliers: {
    read: { 'm-a': 0.05, 'm-b': 0.1 },
    write: { ephemeral_5m: 1.25, ephemeral_1h: 2 }
  }
}

// --- result envelope --------------------------------------------------------

test('parseStream reads one event per non-blank line', () => {
  const events = parseStream('{"type":"a"}\n\n{"type":"b"}\n')
  assert.deepEqual(events.map(e => e.type), ['a', 'b'])
})

test('findInit returns the system/init event', () => {
  const init = findInit(loadStream('result-full.jsonl'))
  assert.equal(init.subtype, 'init')
  assert.equal(init.model, 'claude-opus-5-5')
  assert.equal(init.claude_code_version, '2.1.307')
  assert.equal(findInit([{ type: 'assistant' }]), null)
})

test('result envelope records every field from the final result event', () => {
  const env = resultEnvelope(loadStream('result-full.jsonl'))
  assert.deepEqual(env.duration_ms, { status: 'observed', value: 12345 })
  assert.deepEqual(env.duration_api_ms, { status: 'observed', value: 11000 })
  assert.deepEqual(env.num_turns, { status: 'observed', value: 7 })
  assert.deepEqual(env.total_cost_usd, { status: 'observed', value: 1.2345 })
  assert.deepEqual(env.subtype, { status: 'observed', value: 'success' })
  assert.deepEqual(env.session_id, { status: 'observed', value: 'sess-1' })
  assert.equal(env.result.value, 'Implemented the feature.\n\nShould I also add docs?')
  assert.equal(env.usage.status, 'observed')
  assert.equal(env.usage.value.input_tokens, 1000)
  assert.equal(env.modelUsage.status, 'observed')
  assert.ok('claude-opus-5-5' in env.modelUsage.value)
  assert.equal(env.permission_denials.status, 'observed')
  assert.equal(env.permission_denials.value.length, 1)
})

test('a missing cost is unobserved with the stated reason, never zero', () => {
  const env = resultEnvelope(loadStream('result-missing.jsonl'))
  assert.equal(env.total_cost_usd.status, 'unobserved')
  assert.equal(env.total_cost_usd.value, null)
  assert.equal(env.total_cost_usd.reason, 'result event carried no total_cost_usd')
  assert.equal(env.duration_api_ms.status, 'unobserved')
  assert.match(env.duration_api_ms.reason, /carried no duration_api_ms/)
  assert.equal(env.usage.status, 'unobserved')
  assert.equal(env.modelUsage.status, 'unobserved')
  // What the event did carry stays observed, including an empty denial list.
  assert.deepEqual(env.num_turns, { status: 'observed', value: 3 })
  assert.deepEqual(env.subtype, { status: 'observed', value: 'error_max_turns' })
  assert.deepEqual(env.permission_denials, { status: 'observed', value: [] })
})

test('a stream with no result event leaves every field unobserved', () => {
  const env = resultEnvelope(loadStream('no-result.jsonl'))
  for (const field of ['duration_ms', 'total_cost_usd', 'usage', 'subtype', 'session_id', 'result']) {
    assert.equal(env[field].status, 'unobserved', field)
    assert.equal(env[field].value, null, field)
    assert.match(env[field].reason, /no result event/, field)
  }
})

test('the last result event wins', () => {
  const events = [
    { type: 'result', subtype: 'success', total_cost_usd: 1, result: 'first' },
    { type: 'result', subtype: 'success', total_cost_usd: 2, result: 'second' }
  ]
  const env = resultEnvelope(events)
  assert.equal(env.total_cost_usd.value, 2)
  assert.equal(env.result.value, 'second')
})

// --- token classes ----------------------------------------------------------

test('token classes stay separate and are never summed', () => {
  const usage = readUsage('result-full.jsonl')
  const classes = tokenClasses(usage)
  assert.deepEqual(classes, {
    input: 1000,
    output: 500,
    cacheRead: 20000,
    cacheCreation5m: 400,
    cacheCreation1h: 100
  })
  assert.deepEqual(Object.keys(classes).sort(), [
    'cacheCreation1h',
    'cacheCreation5m',
    'cacheRead',
    'input',
    'output'
  ])
  assert.ok(!('total' in classes))
})

function readUsage(name) {
  return loadStream(name).find(e => e.type === 'result').usage
}

// --- tallies ----------------------------------------------------------------

test('three chunks of one message.id count their tool once', () => {
  const chunk = (content) => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'msg_X', role: 'assistant', content, usage: { input_tokens: 1, output_tokens: 1 } }
  })
  const events = [
    chunk([{ type: 'text', text: 'a' }]),
    chunk([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]),
    chunk([{ type: 'text', text: 'b' }])
  ]
  assert.equal(dedupeByMessageId(events).length, 1)
  assert.deepEqual(tallyStream(events).tools, { Read: 1 })
})

test('a chunk repeating the same tool_use block does not count it twice', () => {
  const block = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }
  const chunk = () => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'msg_X', role: 'assistant', content: [block] }
  })
  assert.deepEqual(tallyStream([chunk(), chunk()]).tools, { Bash: 1 })
})

test('dedupeByMessageId keeps distinct ids apart and ignores non-assistant events', () => {
  const events = loadStream('tallies.jsonl')
  const deduped = dedupeByMessageId(events)
  const ids = deduped.map(e => e.message.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(
    [...ids].sort(),
    ['msg_A', 'msg_B', 'msg_C', 'msg_D', 'msg_E', 'msg_T1', 'msg_T2']
  )
})

test('tallies count tools by name, subagents by parent_tool_use_id, denials and retries', () => {
  const tally = tallyStream(loadStream('tallies.jsonl'))
  // Read: toolu_1 (three chunks of msg_A), toolu_3, and toolu_5 inside a subagent.
  assert.deepEqual(tally.tools, { Read: 3, Bash: 1, Task: 2, Grep: 1 })
  assert.equal(tally.subagents, 2)
  assert.equal(tally.permissionDenied, 1)
  assert.equal(tally.apiRetry, 2)
})

test('the heartbeat of a slow tool call is no subagent', () => {
  const beat = id => ({ type: 'tool_progress', tool_use_id: `${id}-heartbeat-0`, tool_name: 'Bash', parent_tool_use_id: id, heartbeat: true })
  assert.equal(tallyStream([beat('toolu_a'), beat('toolu_b')]).subagents, 0)
  const message = { type: 'user', parent_tool_use_id: 'toolu_agent', message: { role: 'user', content: [] } }
  assert.equal(tallyStream([beat('toolu_a'), message, beat('toolu_agent')]).subagents, 1)
})

test('a stream with no subagent traffic reports zero subagents', () => {
  const tally = tallyStream(loadStream('result-full.jsonl'))
  assert.equal(tally.subagents, 0)
  assert.equal(tally.permissionDenied, 0)
  assert.equal(tally.apiRetry, 0)
})

// --- transcript recompute ---------------------------------------------------

test('recompute walks the parent and subagent transcripts and dedupes by message.id', () => {
  const run = recomputeTranscripts(join(TRANSCRIPTS, 'run-ok'), { prices: PRICES })
  assert.equal(run.files, 2)

  // msg_P1 is written on three lines with identical usage and counts once.
  assert.deepEqual(run.perModel['m-a'].tokens, {
    input: 1_500_000,
    output: 300_000,
    cacheRead: 3_000_000,
    cacheCreation5m: 400_000,
    cacheCreation1h: 300_000
  })
  assert.deepEqual(run.perModel['m-b'].tokens, {
    input: 500_000,
    output: 50_000,
    cacheRead: 0,
    cacheCreation5m: 0,
    cacheCreation1h: 0
  })
  assert.ok(!('total' in run.perModel['m-a'].tokens))

  // m-a: 1.5*2 + 0.3*10 + 3*(2*0.05) + 0.4*(2*1.25) + 0.3*(2*2) = 3 + 3 + 0.3 + 1 + 1.2
  close(run.perModel['m-a'].usd, 8.5, 'm-a')
  // m-b: 0.5*4 + 0.05*20
  close(run.perModel['m-b'].usd, 3, 'm-b')
})

test('an unknown model is unobserved while the other models are still priced', () => {
  const run = recomputeTranscripts(join(TRANSCRIPTS, 'run-ok'), { prices: PRICES })
  const mystery = run.perModel['claude-mystery-9']
  assert.equal(mystery.usd, null)
  assert.equal(mystery.status, 'unobserved')
  assert.match(mystery.reason, /claude-mystery-9/)
  assert.deepEqual(run.unobserved.map(u => u.model), ['claude-mystery-9'])
  // The scored figure covers the priced models only.
  close(run.scoredUsd, 11.5, 'scored')
  assert.equal(run.perModel['m-a'].status, 'observed')
})

test('the ceiling figure charges the unknown model at the price table highest rates', () => {
  const run = recomputeTranscripts(join(TRANSCRIPTS, 'run-ok'), { prices: PRICES })
  // 1M of each class at input 4, output 20, read 4*0.1, 5m 4*1.25, 1h 4*2
  //   = 4 + 20 + 0.4 + 5 + 8 = 37.4, on top of the priced 11.5.
  close(run.ceilingUsd, 11.5 + 37.4, 'ceiling')
  // The scored cost for that model stays unobserved: the ceiling does not leak into it.
  assert.equal(run.perModel['claude-mystery-9'].usd, null)
})

test('with every model priced the ceiling figure equals the scored figure', () => {
  const run = recomputeTranscripts(join(TRANSCRIPTS, 'run-priced'), { prices: PRICES })
  assert.deepEqual(run.unobserved, [])
  // 1*2 + 0.1*10 + 2*(2*0.05) + 0.4*(2*1.25) + 0.1*(2*2) = 2 + 1 + 0.2 + 1 + 0.4
  close(run.scoredUsd, 4.6, 'scored')
  close(run.ceilingUsd, 4.6, 'ceiling')
})

test('no transcripts is unobserved, never zero', () => {
  const empty = mkdtempSync(join(tmpdir(), 'chrono-empty-cfg-'))
  try {
    const run = recomputeTranscripts(empty, { prices: PRICES })
    assert.equal(run.files, 0)
    assert.equal(run.scoredUsd, null)
    assert.match(run.reason, /no transcripts/)
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
})

test('the envelope gap is stored beside the recompute with its reason', () => {
  const gap = reconcileCost({ recomputeUsd: 3.1, envelopeUsd: 3.25 })
  assert.equal(gap.recomputeUsd, 3.1)
  assert.equal(gap.envelopeUsd, 3.25)
  close(gap.gapUsd, 0.15, 'gap')
  assert.equal(gap.reason, 'envelope includes calls absent from transcripts')
})

// --- envelope figure over resume chains -------------------------------------

test('a three-step resume chain contributes only its last envelope', () => {
  const figure = envelopeFigure([
    { kind: 'claude', resume: 'none', costUsd: 1.0 },
    { kind: 'claude', resume: 'last', costUsd: 2.5 },
    { kind: 'claude', resume: 'continue', costUsd: 4.0 }
  ])
  close(figure.usd, 4.0, 'chain')
  assert.equal(figure.chains, 1)
})

test('a fresh-session step starts a new chain', () => {
  const figure = envelopeFigure([
    { kind: 'claude', resume: 'none', costUsd: 1.0 },
    { kind: 'claude', resume: 'last', costUsd: 2.0 },
    { kind: 'claude', resume: 'none', costUsd: 0.7 },
    { kind: 'claude', resume: 'last', costUsd: 1.2 }
  ])
  close(figure.usd, 3.2, 'two chains')
  assert.equal(figure.chains, 2)
})

test('a shell step has no envelope and adds nothing', () => {
  const figure = envelopeFigure([
    { kind: 'claude', resume: 'none', costUsd: 1.0 },
    { kind: 'claude', resume: 'last', costUsd: 2.0 },
    { kind: 'shell', resume: 'none', costUsd: null }
  ])
  close(figure.usd, 2.0, 'shell adds nothing')
  assert.equal(figure.chains, 1)
})

// --- session feedback -------------------------------------------------------

test('session feedback keeps gate questions verbatim with their step index', () => {
  const feedback = sessionFeedback({
    finalResult: 'All done.',
    resumes: [
      { step: 1, rule: 'gate', question: 'Which storage should I use?' },
      { step: 2, rule: 'repeat' },
      { step: 2, rule: 'gate', question: 'Shall I proceed?' }
    ]
  })
  assert.equal(feedback.finalResult, 'All done.')
  assert.deepEqual(feedback.gateQuestions, [
    { step: 1, question: 'Which storage should I use?' },
    { step: 2, question: 'Shall I proceed?' }
  ])
  assert.equal(feedback.gateHits, 2)
  assert.equal(feedback.repeats, 1)
})

test('session feedback with no resumes reports zero hits and no questions', () => {
  const feedback = sessionFeedback({ finalResult: 'ok', resumes: [] })
  assert.deepEqual(feedback.gateQuestions, [])
  assert.equal(feedback.gateHits, 0)
  assert.equal(feedback.repeats, 0)
})

// --- tiered models (priced per request by prompt length) ---------------------

const TIERED = {
  id: 'test-tiered',
  perMillionTokens: {
    ...PRICES.perMillionTokens,
    'm-t': { input: 1, output: 5, longPrompt: { threshold: 100000, input: 8, output: 40 } }
  },
  cacheMultipliers: {
    read: { ...PRICES.cacheMultipliers.read, 'm-t': 0.1 },
    write: PRICES.cacheMultipliers.write
  }
}

/** One assistant line per message, in a fresh config directory; `fn` gets the directory. */
function withTranscripts(messages, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'chronometer-tier-'))
  try {
    const lines = messages.map(m => {
      const usage = {
        input_tokens: m.input ?? 0,
        output_tokens: m.output ?? 0,
        cache_read_input_tokens: m.cacheRead ?? 0
      }
      if (m.rawCreation) usage.cache_creation_input_tokens = m.rawCreation
      else usage.cache_creation = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }
      return JSON.stringify({
        type: 'assistant',
        message: { id: m.id, model: m.model ?? 'm-t', role: 'assistant', content: [], usage }
      })
    })
    mkdirSync(join(dir, 'projects', 'p'), { recursive: true })
    writeFileSync(join(dir, 'projects', 'p', 's.jsonl'), lines.join('\n') + '\n')
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const tiered = messages =>
  withTranscripts(messages, dir => recomputeTranscripts(dir, { prices: TIERED }))

test('a prompt of exactly the threshold is priced at the base rates', () => {
  const run = tiered([{ id: 'a', input: 100000, output: 10000 }])
  close(run.perModel['m-t'].usd, 0.15, 'usd')
})

test('a prompt one token over the threshold is priced at the long rates', () => {
  const run = tiered([{ id: 'a', input: 100001, output: 10000 }])
  close(run.perModel['m-t'].usd, 1.2, 'usd')
})

test('a long prompt made mostly of cache reads takes the long rates for every class', () => {
  const run = tiered([{ id: 'a', input: 2000, cacheRead: 150000 }])
  close(run.perModel['m-t'].usd, 0.136, 'usd')
})

test('two messages on either side of the threshold sum, with one token total per class', () => {
  const run = tiered([
    { id: 'a', input: 100000, output: 10000 },
    { id: 'b', input: 100001, output: 10000 }
  ])
  const entry = run.perModel['m-t']
  close(entry.usd, 1.35, 'usd')
  assert.equal(entry.status, 'observed')
  assert.equal(entry.tokens.input, 200001)
  assert.equal(entry.tokens.output, 20000)
})

test('a tiered message with a cache-write aggregate and no split is unobserved', () => {
  const run = tiered([{ id: 'a', input: 10, output: 10, rawCreation: 5 }])
  assert.equal(run.perModel['m-t'].usd, null)
  assert.equal(run.perModel['m-t'].status, 'unobserved')
})

test('the ceiling takes the long-prompt rates into account', () => {
  const run = recomputeTranscripts(join(TRANSCRIPTS, 'run-ok'), { prices: TIERED })
  // claude-mystery-9: 1M of each class at input 8, output 40, read 8*0.1, 5m 8*1.25, 1h 8*2
  //   = 8 + 40 + 0.8 + 10 + 16 = 74.8, on top of the priced 11.5.
  close(run.ceilingUsd, 11.5 + 74.8, 'ceiling')
})

// --- the shipped table --------------------------------------------------------

test('the shipped table has the id of 2026-12-22', () => {
  assert.equal(MODEL_PRICES.id, 'anthropic-list-2026-12-22')
})

test('the shipped table prices the 5.5 and 5.6 models and every phase model', () => {
  const priced = Object.keys(MODEL_PRICES.perMillionTokens)
  for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
    assert.ok(priced.includes(model), model)
  }
  for (const file of readdirSync(join(HERE, '..', 'phases')).filter(n => n.endsWith('.json'))) {
    const phase = JSON.parse(readFileSync(join(HERE, '..', 'phases', file), 'utf8'))
    assert.ok(priced.includes(phase.model), `${file}: ${phase.model}`)
  }
})

test('Opus 5.6 and Sonnet 5.6 cost what the published list says, cache reads included', () => {
  const usage = { inputTokens: 1e6, outputTokens: 1e6, cacheReadInputTokens: 1e6, cacheCreationInputTokens: { ephemeral_5m: 1e6, ephemeral_1h: 1e6 } }
  close(priceUsage(usage, 'claude-opus-5-6', MODEL_PRICES).usd, 4 + 20 + 0.2 + 5 + 8, 'opus')
  close(priceUsage(usage, 'claude-sonnet-5-6', MODEL_PRICES).usd, 2 + 10 + 0.1 + 2.5 + 4, 'sonnet')
})

test('a million Sonnet 5.5 cache reads cost $0.10', () => {
  const priced = priceUsage(
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 1e6,
      cacheCreationInputTokens: { ephemeral_5m: 0, ephemeral_1h: 0 }
    },
    'claude-sonnet-5-5',
    MODEL_PRICES
  )
  close(priced.usd, 0.1, 'usd')
})

test('shipped Haiku 5.5 prices a short and a long prompt at their own tiers', () => {
  const price = input =>
    withTranscripts([{ id: 'a', input, model: 'claude-haiku-5-5' }], dir =>
      recomputeTranscripts(dir, { prices: MODEL_PRICES })
    ).perModel['claude-haiku-5-5'].usd
  close(price(50000), 0.005, 'short')
  close(price(150000), 0.075, 'long')
})

test('lastAssistantMessages: the last assistant message of each transcript modified since a time, subagents included', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'chrono-last-'))
  try {
    const dir = join(cfg, 'projects', '-p')
    mkdirSync(join(dir, 'subagents'), { recursive: true })
    const line = (id, text) => JSON.stringify({ type: 'assistant', message: { id, model: 'm-a', role: 'assistant', content: [{ type: 'text', text }] } })
    const user = JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } })
    writeFileSync(join(dir, 'a.jsonl'), [line('m1', 'first'), user, line('m2', 'second'), JSON.stringify({ type: 'system', subtype: 'x' }), 'not json'].join('\n') + '\n')
    writeFileSync(join(dir, 'subagents', 'agent-1.jsonl'), line('m3', 'sub') + '\n')
    writeFileSync(join(dir, 'b.jsonl'), user + '\n')
    writeFileSync(join(dir, 'old.jsonl'), line('m4', 'old') + '\n')
    const past = new Date(Date.now() - 3_600_000)
    utimesSync(join(dir, 'old.jsonl'), past, past)

    const ids = list => list.map(({ file, event }) => [relative(cfg, file), event.message.id]).sort()
    assert.deepEqual(ids(lastAssistantMessages(cfg, { sinceMs: Date.now() - 60_000 })), [
      [join('projects', '-p', 'a.jsonl'), 'm2'],
      [join('projects', '-p', 'subagents', 'agent-1.jsonl'), 'm3']
    ])
    assert.equal(lastAssistantMessages(cfg).length, 3, 'with no sinceMs every file with an assistant message counts')
    assert.deepEqual(lastAssistantMessages(join(cfg, 'missing')), [])
  } finally {
    rmSync(cfg, { recursive: true, force: true })
  }
})

// --- lib/shell.mjs: the timeout contract ---------------------------------------------

test('shell: a timeoutMs of Infinity or 0 means no limit and a fraction is rounded up, never a throw', () => {
  for (const timeoutMs of [Infinity, 0, 5000.5]) {
    const run = shell('echo ok', { timeoutMs })
    assert.equal(run.exitCode, 0, `timeoutMs ${timeoutMs}`)
    assert.equal(run.stdout.trim(), 'ok')
    assert.equal(run.error, null)
  }
  const slow = shell('sleep 5', { timeoutMs: 150.2 })
  assert.equal(slow.exitCode, null)
  assert.match(slow.error, /^timed out after 151 ms and was killed \(SIGKILL\)$/)
})

test('shell: a timeout while a process the command started still holds stdout is a null exit code, and says so', () => {
  // sh exits at once with 0; its background sleep keeps the pipe open past the timeout
  const run = shell('sleep 2 & echo started', { timeoutMs: 200 })
  assert.equal(run.exitCode, null, 'never the exit code of a run whose output may be cut short')
  assert.equal(run.stdout.trim(), 'started')
  assert.match(run.error, /^timed out after 200 ms waiting for output; a process the command started still held stdout$/)
})
