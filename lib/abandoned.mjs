// Runs that were started and got no ledger row (spec: run-driver "Abandoned runs").
//
// A run cut short by an interrupt, a usage limit, another API error that stops the phase, or a crash has
// no row, so its cell runs again. What it spent was still spent. The driver writes `started.json` into
// every run directory before the arm starts, and `abandoned.json` when it stops the run itself. A run
// directory of the phase that no row names is an abandoned run. One made before these files existed is
// recognised by its stamp: a stamp belongs to one driver start, and so to one phase.
//
// The spend is `abandoned.json`'s when the driver could still read the transcripts. Otherwise it is what
// the steps that ended reported, which is a lower bound: the step in progress reported nothing.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const STARTED_FILE = 'started.json'
export const ABANDONED_FILE = 'abandoned.json'

const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n')

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const dirsIn = dir =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
    : []

/** Written into a run directory before anything of the run is prepared: whose cell it is. */
export function writeStarted(runDir, { phase, task, arm, rep, startedAt }) {
  writeJson(join(runDir, STARTED_FILE), { phase, task, arm, rep, startedAt })
}

/**
 * Written when the driver stops a run that gets no row. `spendUsd` is the run's spend as the phase ceiling
 * counts it, or null with a reason when it could not be read.
 */
export function writeAbandoned(runDir, { reason, spendUsd = null, spendReason = null, at = new Date().toISOString() }) {
  const usd = finite(spendUsd)
  writeJson(join(runDir, ABANDONED_FILE), { reason, spendUsd: usd, ...(usd === null ? { spendReason: spendReason ?? 'the spend was not read' } : {}), at })
}

/** The envelope cost of the steps of a run directory that ended, or null when none reported one. */
function endedStepsUsd(runDir) {
  // Steps of one session report a running total, so a session counts with its last figure alone.
  const bySession = new Map()
  for (const name of dirsIn(join(runDir, 'steps')).sort((a, b) => Number(a) - Number(b))) {
    const result = readJson(join(runDir, 'steps', name, 'result.json'))
    const usd = finite(result?.total_cost_usd)
    if (usd !== null) bySession.set(result.session_id ?? `step ${name}`, usd)
  }
  return bySession.size ? [...bySession.values()].reduce((sum, usd) => sum + usd, 0) : null
}

/**
 * The runs of `phaseId` that have a directory and no row, in directory order. `rows` are the rows of every
 * phase, so a directory that another phase's row names is never taken for this one's.
 *
 * @returns {{ runDir: string, task: string, arm: string, rep: number, reason: string, spendUsd: number|null, lowerBound: boolean }[]}
 *   `runDir` is `<stamp>/<task>/<arm>/<rep>`; `lowerBound` is true when the figure leaves out the step in progress.
 */
export function abandonedRuns({ runsDir, rows, phaseId }) {
  const recorded = new Set(rows.filter(row => typeof row.runDir === 'string').map(row => row.runDir.split(/[\\/]/).slice(-4).join('/')))
  const stamps = new Set(rows.filter(row => row.phase === phaseId).map(row => row.stamp))
  const out = []
  for (const stamp of dirsIn(runsDir)) {
    for (const task of dirsIn(join(runsDir, stamp))) {
      for (const arm of dirsIn(join(runsDir, stamp, task))) {
        for (const rep of dirsIn(join(runsDir, stamp, task, arm))) {
          const runDir = [stamp, task, arm, rep].join('/')
          if (!/^[1-9]\d*$/.test(rep) || recorded.has(runDir)) continue
          const dir = join(runsDir, stamp, task, arm, rep)
          const started = readJson(join(dir, STARTED_FILE))
          if (started ? started.phase !== phaseId : !stamps.has(stamp)) continue
          const record = readJson(join(dir, ABANDONED_FILE))
          const known = finite(record?.spendUsd)
          out.push({
            runDir,
            task,
            arm,
            rep: Number(rep),
            reason: record?.reason ?? 'the driver ended without recording why',
            spendUsd: known ?? endedStepsUsd(dir),
            lowerBound: known === null
          })
        }
      }
    }
  }
  return out
}

/** What a phase's abandoned runs spent, as far as it is known: a run without a figure adds nothing. */
export const abandonedSpend = abandoned => abandoned.reduce((sum, run) => sum + (run.spendUsd ?? 0), 0)
