// Transcript recompute (spec: process-capture "Transcript recompute"; design D27).
//
// The deduplicated recompute over a run's own transcript files is the run's scored cost and
// token figure. One rule covers claude steps, shell steps, resumed sessions and subagents.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { dedupeByMessageId, parseStream, tokenClasses } from './stream.mjs'
import { priceUsage } from './prices.mjs'

const CLASSES = ['input', 'output', 'cacheRead', 'cacheCreation5m', 'cacheCreation1h']
const CLASS_LABEL = {
  input: 'input_tokens',
  output: 'output_tokens',
  cacheRead: 'cache_read_input_tokens',
  cacheCreation5m: 'cache_creation.ephemeral_5m_input_tokens',
  cacheCreation1h: 'cache_creation.ephemeral_1h_input_tokens'
}

const zeroTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheCreation5m: 0, cacheCreation1h: 0 })

/** Every `*.jsonl` under `dir`, including `subagents/agent-*.jsonl`, in a stable order. */
function listJsonl(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    const info = statSync(full)
    if (info.isDirectory()) out.push(...listJsonl(full))
    else if (name.endsWith('.jsonl')) out.push(full)
  }
  return out
}

/** The price of one model's token tallies, in the shape `priceUsage` takes. */
function priceTokens(tokens, model, prices) {
  return priceUsage(
    {
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cacheReadInputTokens: tokens.cacheRead,
      cacheCreationInputTokens: {
        ephemeral_5m: tokens.cacheCreation5m,
        ephemeral_1h: tokens.cacheCreation1h
      }
    },
    model,
    prices
  )
}

/** The model's long-prompt part of the table, or null where it has none or it is malformed. */
function longPart(prices, model) {
  const table = prices?.perMillionTokens
  if (!table || !Object.prototype.hasOwnProperty.call(table, model)) return null
  const part = table[model]?.longPrompt
  if (!part || !Number.isFinite(Number(part.threshold))) return null
  return part
}

/** The same table with `model`'s entry carrying the long-prompt rates in place of its base rates. */
function longTable(prices, model) {
  const part = longPart(prices, model)
  const { longPrompt: _drop, ...base } = prices.perMillionTokens[model]
  return {
    ...prices,
    perMillionTokens: {
      ...prices.perMillionTokens,
      [model]: { ...base, input: part.input, output: part.output }
    }
  }
}

/**
 * A model priced by prompt length: the base tally priced at the base rates plus the long tally
 * priced at the long rates. Either tally unpriceable makes the model unpriced, with that reason.
 */
function priceTiered(entry, longTokens, model, prices) {
  const base = zeroTokens()
  for (const cls of CLASSES) base[cls] = entry.tokens[cls] - longTokens[cls]
  const low = priceTokens(base, model, prices)
  if (low.usd === null) return low
  const high = priceTokens(longTokens, model, longTable(prices, model))
  if (high.usd === null) return high
  return { usd: low.usd + high.usd, reason: null, priceTable: prices.id }
}

/**
 * Each token class at the dearest rate the table lists for it. The product of the dearest input
 * rate and the dearest multiplier is used for the cached classes, so the figure is at least what
 * any single listed model would cost and an unlisted model is never undercounted.
 */
function highestRates(prices) {
  const models = []
  for (const m of Object.values(prices?.perMillionTokens ?? {})) {
    models.push(m)
    if (m?.longPrompt) models.push(m.longPrompt)
  }
  const maxOf = values => values.reduce((m, v) => (Number.isFinite(v) && v > m ? v : m), 0)
  const input = maxOf(models.map(m => Number(m.input)))
  const output = maxOf(models.map(m => Number(m.output)))
  const read = maxOf(Object.values(prices?.cacheMultipliers?.read ?? {}))
  const write = prices?.cacheMultipliers?.write ?? {}
  return {
    input,
    output,
    cacheRead: input * read,
    cacheCreation5m: input * Number(write.ephemeral_5m ?? 0),
    cacheCreation1h: input * Number(write.ephemeral_1h ?? 0)
  }
}

function chargeAt(tokens, rates) {
  let usd = 0
  for (const cls of CLASSES) usd += (tokens[cls] / 1e6) * rates[cls]
  return usd
}

/**
 * Tokens and list-price cost per model, from `<cfgDir>/projects/**\/*.jsonl`.
 *
 * - `perModel[m]`: `{ tokens, usd, status, reason? }`. A model the table does not price, or one
 *   whose usage left a class unmeasured, is `unobserved` with `usd: null` and the reason.
 * - `scoredUsd`: the sum over priced models only, or null when none could be priced.
 * - `ceilingUsd`: `scoredUsd` plus every unobserved model's measured tokens charged at the
 *   table's highest rates. It is what the phase ceiling and the shell watchdog read.
 * - `files`: how many transcript files were read; `unobserved`: `{ model, reason }[]`.
 *
 * With no transcripts the figures are null with a reason, never zero.
 *
 * @param {string} cfgDir
 * @param {{ prices: object }} o
 */
export function recomputeTranscripts(cfgDir, { prices }) {
  const files = listJsonl(join(cfgDir, 'projects'))
  const empty = reason => ({
    files: files.length,
    messages: 0,
    perModel: {},
    scoredUsd: null,
    ceilingUsd: null,
    unobserved: [],
    reason
  })
  if (files.length === 0) {
    return empty(`no transcripts found under ${join(cfgDir, 'projects')}`)
  }

  const events = []
  for (const file of files) events.push(...parseStream(readFileSync(file, 'utf8')))
  const messages = dedupeByMessageId(events).filter(e => isObjectUsage(e.message.usage))

  const perModel = {}
  const unmeasured = new Map()
  const longTally = new Map()
  let counted = 0
  for (const event of messages) {
    const classes = tokenClasses(event.message.usage)
    const model = typeof event.message.model === 'string' && event.message.model ? event.message.model : 'unknown'
    // The CLI writes zero-usage `<synthetic>` messages for its own errors; they cost nothing.
    if (model === '<synthetic>' && CLASSES.every(c => !classes[c])) continue
    counted += 1
    const entry = (perModel[model] ??= { tokens: zeroTokens(), usd: null, status: 'unobserved' })
    for (const cls of CLASSES) {
      if (classes[cls] === null) {
        if (!unmeasured.has(model)) unmeasured.set(model, new Set())
        unmeasured.get(model).add(cls)
      } else {
        entry.tokens[cls] += classes[cls]
      }
    }
    // A tiered model's message goes to the long tally when its own prompt (input, cache reads
    // and cache writes together) is over the threshold; exactly at the threshold stays base.
    const part = longPart(prices, model)
    if (part && CLASSES.every(c => classes[c] !== null)) {
      const prompt = classes.input + classes.cacheRead + classes.cacheCreation5m + classes.cacheCreation1h
      if (prompt > Number(part.threshold)) {
        if (!longTally.has(model)) longTally.set(model, zeroTokens())
        const tally = longTally.get(model)
        for (const cls of CLASSES) tally[cls] += classes[cls]
      }
    }
  }
  if (counted === 0) return empty('transcripts carried no assistant usage')

  const rates = highestRates(prices)
  let scored = 0
  let anyPriced = false
  let ceiling = 0
  const unobserved = []
  for (const [model, entry] of Object.entries(perModel)) {
    const missing = unmeasured.get(model)
    let priced
    if (missing) {
      const names = [...missing].map(c => CLASS_LABEL[c]).join(', ')
      priced = { usd: null, reason: `transcript usage for ${model} left ${names} unmeasured` }
    } else {
      priced = longPart(prices, model)
        ? priceTiered(entry, longTally.get(model) ?? zeroTokens(), model, prices)
        : priceTokens(entry.tokens, model, prices)
    }
    if (priced.usd === null) {
      entry.usd = null
      entry.status = 'unobserved'
      entry.reason = priced.reason
      unobserved.push({ model, reason: priced.reason })
      ceiling += chargeAt(entry.tokens, rates)
    } else {
      entry.usd = priced.usd
      entry.status = 'observed'
      anyPriced = true
      scored += priced.usd
      ceiling += priced.usd
    }
  }
  return {
    files: files.length,
    messages: counted,
    perModel,
    scoredUsd: anyPriced ? scored : null,
    ceilingUsd: ceiling,
    unobserved,
    reason: anyPriced ? null : 'no model in the transcripts could be priced'
  }
}

function isObjectUsage(usage) {
  return usage !== null && typeof usage === 'object' && !Array.isArray(usage)
}

/**
 * The last assistant message of every transcript under `<cfgDir>/projects` (subagents included)
 * whose file was modified at or after `sinceMs`, as `{ file, event }`. A file with no assistant
 * message, or one that vanished or cannot be read, is left out. lib/claude-p.mjs reads it to tell a
 * shell step's usage limit, or another API error that stops the phase, from any other failure.
 *
 * @param {string} cfgDir
 * @param {{ sinceMs?: number }} [o]
 * @returns {Array<{ file: string, event: object }>}
 */
export function lastAssistantMessages(cfgDir, { sinceMs = 0 } = {}) {
  const out = []
  for (const file of listJsonl(join(cfgDir, 'projects'))) {
    let text
    try {
      if (statSync(file).mtimeMs < sinceMs) continue
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const event = parseStream(text).findLast(e => e.type === 'assistant' && e.message !== null && typeof e.message === 'object')
    if (event) out.push({ file, event })
  }
  return out
}

const GAP_EPSILON = 1e-9

/**
 * The recompute and the envelope figure side by side, with the gap between them and its reason.
 * Both are stored; neither is adjusted to match the other. A missing figure leaves the gap null.
 */
export function reconcileCost({ recomputeUsd, envelopeUsd }) {
  const known = v => typeof v === 'number' && Number.isFinite(v)
  if (!known(recomputeUsd) || !known(envelopeUsd)) {
    return {
      recomputeUsd: known(recomputeUsd) ? recomputeUsd : null,
      envelopeUsd: known(envelopeUsd) ? envelopeUsd : null,
      gapUsd: null,
      reason: 'a figure is unobserved, so there is no gap to report'
    }
  }
  const gapUsd = envelopeUsd - recomputeUsd
  let reason
  if (Math.abs(gapUsd) < GAP_EPSILON) reason = 'no gap'
  else if (gapUsd > 0) reason = 'envelope includes calls absent from transcripts'
  else reason = 'transcripts price above the envelope'
  return { recomputeUsd, envelopeUsd, gapUsd, reason }
}
