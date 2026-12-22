// Copied from interlock v1.7.0 (eff18b6) lib/limits.mjs MODEL_PRICES
// Copied from interlock v1.7.0 (eff18b6) evals/ship/arms.mjs priceUsage
// Copied from interlock v1.7.0 (eff18b6) evals/ship/arms.mjs unmeasuredField
// Copied from interlock v1.7.0 (eff18b6) evals/ship/arms.mjs isCount
//
// The list-price table and the pricer, copied from Interlock v1.7.0 (design D21). The table
// (`MODEL_PRICES`) was then revised here on 2026-12-10 against the published list: a new id, the
// Sonnet 5.5 cache-read multiplier, and Haiku 5.5 with a long-prompt part; and on 2026-12-22, with
// Opus 5.6 and Sonnet 5.6. `priceUsage`,
// `unmeasuredField` and `isCount` are unchanged. Comments that name
// Interlock's own files (`evals/ship/run.mjs`, `interlock limits`, `formatLimits()`) describe
// where the code was copied from and do not exist here. The readers in this repository are
// lib/transcript.mjs (scored, ceiling and watchdog figures) and bin/report.mjs. The judge is
// never priced from this table: its cost is its own result envelope (design D27).

/**
 * The price table the outcome eval converts measured tokens into dollars with,
 * so `EVAL_CAPS.shipEvalCostUsd` can be a ceiling on money rather than on a
 * token count nobody can compare across models (design D6).
 *
 * A separate export from EVAL_CAPS for the reason EFFORT and LANE_CAPS are: the
 * cap groups hold scalars a code path obeys, and this is a table. It lives here
 * all the same, because a price written in the runner and echoed in a workflow
 * would drift exactly like a prose cap.
 *
 * `id` IS THE LOAD-BEARING FIELD. It travels on every recorded result row, so a
 * later price revision cannot silently reinterpret rows written under the old
 * one. Revising a price therefore means a NEW id, never an edit to a number
 * under the existing one — old rows keep meaning what they meant, and a reader
 * comparing across a revision can see that it happened.
 *
 * The figures are the published list prices for each tier, in US dollars per
 * million tokens, as of the date in the id. They are an input to a ceiling and
 * to a recorded estimate — never to a bill, and never to a gate.
 *
 * A model that is not in the table yields NO cost figure: the runner records the
 * spend as absent with that reason rather than pricing it at zero or guessing a
 * tier from the name. An unpriced run still runs; it just cannot be counted
 * against the ceiling, and the sweep says so.
 *
 * Read by `evals/ship/run.mjs` through `interlock limits --json`; printed by
 * `formatLimits()` below.
 */
export const MODEL_PRICES = {
  // A NEW id again on 2026-12-22, when Opus 5.6 and Sonnet 5.6 joined the published list at the
  // prices of their 5.5 models. Rows written under `anthropic-list-2026-12` keep that id.
  //
  // The revision before it was a new id too, not an edit under `anthropic-list-2026-10`. The published list of December 2026
  // prices a Sonnet 5.5 cache hit at 0.05x input (the October table had 0.1x) and adds Haiku 5.5,
  // which is priced per request by prompt length. A row recorded under the October id keeps the
  // id, and the meaning, it was written with.
  id: 'anthropic-list-2026-12-22',
  perMillionTokens: {
    'claude-opus-5-6': { input: 4, output: 20 },
    'claude-opus-5-5': { input: 4, output: 20 },
    'claude-sonnet-5-6': { input: 2, output: 10 },
    'claude-sonnet-5-5': { input: 2, output: 10 },
    // `longPrompt`: a request whose prompt (input + cache-read + cache-write tokens) is over
    // `threshold` tokens is priced at these `input` and `output` rates instead. Exactly at the
    // threshold takes the base rates. The cache multipliers are the same in both tiers.
    'claude-haiku-5-5': { input: 0.1, output: 0.5, longPrompt: { threshold: 100000, input: 0.5, output: 2.5 } },
    'claude-haiku-4-5': { input: 1, output: 5 }
  },
  /**
   * What a cached prefix costs, as multipliers on the model's own `input` rate.
   *
   * `read` is keyed by MODEL, by the same ids as `perMillionTokens`, because the
   * published read multiplier is not one figure: Opus and Sonnet 5.5 and 5.6 read at
   * 0.05x while Haiku 4.5 and Haiku 5.5 read at 0.1x. A model in `perMillionTokens` with no
   * entry here is unpriced — the pricer never falls back to some other model's
   * read multiplier.
   *
   * `write` is keyed by LIFETIME TIER, shared across every model the table
   * prices, and is never flattened: a prefix written for five minutes and one
   * written for an hour are different prices, and a total that added them could
   * not be priced back apart. The keys are the tier names the host's usage
   * envelope reports them under, so a recorded figure and its multiplier are
   * looked up by the same string.
   *
   * Read by `priceUsage` in `evals/ship/arms.mjs`, by these names
   * (`cacheMultipliers.read[model]`, `cacheMultipliers.write[tier]`). They live
   * in the table rather than beside it so the two cannot drift — a run priced
   * against one id and multiplied by a differently versioned constant is
   * attributable to nothing.
   */
  cacheMultipliers: {
    read: {
      'claude-opus-5-6': 0.05,
      'claude-opus-5-5': 0.05,
      'claude-sonnet-5-6': 0.05,
      'claude-sonnet-5-5': 0.05,
      'claude-haiku-5-5': 0.1,
      'claude-haiku-4-5': 0.1
    },
    write: { ephemeral_5m: 1.25, ephemeral_1h: 2 }
  }
}

/** A finite, non-negative token count — the only value a sum or a price may use. */
function isCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * Why a usage cannot be priced on its own counts, or `null` where every count
 * the price needs was measured.
 *
 * Each reason names the field it is about. A measured zero is a count; `null`,
 * a missing key or anything that is not a non-negative number is not. Inside a
 * present write record a tier the record omits is zero, and a tier it carries
 * as a non-count is an explicit unknown that withholds the whole figure.
 */
function unmeasuredField(usage) {
  if (!usage || typeof usage !== 'object') return 'no usage was measured'
  const why = usage.reason ? ` — ${usage.reason}` : ''
  const cacheWhy = usage.cacheReason ? ` — ${usage.cacheReason}` : why
  if (!isCount(usage.inputTokens)) return `no uncached input count (inputTokens) was measured${why}`
  if (!isCount(usage.outputTokens)) return `no output count (outputTokens) was measured${why}`
  if (!isCount(usage.cacheReadInputTokens)) {
    return `no cache-read count (cacheReadInputTokens) was measured${cacheWhy}`
  }
  const write = usage.cacheCreationInputTokens
  if (!write || typeof write !== 'object' || Array.isArray(write)) {
    return `no cache-write record (cacheCreationInputTokens) was measured${cacheWhy}`
  }
  for (const [tier, count] of Object.entries(write)) {
    if (!isCount(count)) {
      return `the cache-write record carries tier ${tier} as unknown (cacheCreationInputTokens.${tier})${cacheWhy}`
    }
  }
  return null
}

/**
 * What a measured usage tally cost, at a published price table.
 *
 * Four terms, each at its own published rate: uncached input at the model's
 * input rate, output at its output rate, cache reads at the input rate times
 * THAT MODEL's `cacheMultipliers.read`, and each cache-write tier at the input
 * rate times the shared `cacheMultipliers.write` for that tier. `inputTokens` is
 * the uncached count alone, so a cache read is never also billed at base input.
 *
 * `usd: null` with a reason — never a zero, never a partial figure — when any of
 * those counts is absent, when the table prices no model by EXACTLY this string,
 * or when it lists the model but publishes no read multiplier for it. A reason
 * about the table names the table id. An unpriced run still runs; it simply
 * cannot be counted against the ceiling, and the sweep says so.
 */
export function priceUsage(usage, model, prices) {
  const table = prices && prices.perMillionTokens ? prices.perMillionTokens : null
  if (!table) return { usd: null, reason: 'no price table was available' }
  const unpriced = reason => ({ usd: null, reason, priceTable: prices.id })
  const missing = unmeasuredField(usage)
  const also = missing ? `; ${missing}` : ''

  // The exact string, and an own key only: `Claude-Sonnet-5-5`, a trailing
  // space or `constructor` is not a model this table prices.
  const entry =
    typeof model === 'string' && Object.prototype.hasOwnProperty.call(table, model) ? table[model] : null
  if (!entry) {
    return unpriced(`${prices.id} prices no model named "${model}" — the spend is unpriced rather than estimated${also}`)
  }
  const multipliers = prices.cacheMultipliers || {}
  const readMultipliers = multipliers.read && typeof multipliers.read === 'object' ? multipliers.read : {}
  const writeMultipliers = multipliers.write && typeof multipliers.write === 'object' ? multipliers.write : {}
  const readFactor = Object.prototype.hasOwnProperty.call(readMultipliers, model)
    ? prices.cacheMultipliers.read[model]
    : undefined
  if (!isCount(readFactor)) {
    return unpriced(
      `${prices.id} lists "${model}" but publishes no cache read multiplier for it — the spend is ` +
        `unpriced rather than priced at another model's rate${also}`
    )
  }
  if (missing) return unpriced(missing)

  const input = Number(entry.input)
  let usd =
    (usage.inputTokens / 1e6) * input +
    (usage.outputTokens / 1e6) * Number(entry.output) +
    (usage.cacheReadInputTokens / 1e6) * input * readFactor
  for (const [tier, count] of Object.entries(usage.cacheCreationInputTokens)) {
    const writeFactor = Object.prototype.hasOwnProperty.call(writeMultipliers, tier)
      ? prices.cacheMultipliers.write[tier]
      : undefined
    if (!isCount(writeFactor)) {
      return unpriced(`${prices.id} publishes no cache write multiplier for tier "${tier}" — the spend is unpriced`)
    }
    usd += (count / 1e6) * input * writeFactor
  }
  return { usd: Math.round(usd * 10000) / 10000, reason: null, priceTable: prices.id }
}
