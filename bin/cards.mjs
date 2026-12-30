#!/usr/bin/env node
// Cards for a blind reading of the problems a grid holds (problem-count: Cards for a blind reading;
// Cards come from a complete grid; A reader's marks are scored by half; design 10).
//
//   node bin/cards.mjs draw <phase id | phase.json> [--count n] [--seed n]
//   node bin/cards.mjs score <phase id | phase.json>
//
// `draw` reads pass 1 of each grid of runs, results/<phase>/grid/<task>.json, and writes under
// results/<phase>/cards/ the cards (cards.md), what they do not say (key.json) and the marks to fill in
// (marks.json). A card's text comes from the blind copy that the review reads. `score` reads the marks
// and writes score.json. No ledger row, review.json or grid is written, and no model is called.
//
// Importing this module runs nothing.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { DEFAULT_CARDS, MARK_VALUES, chooseCards, isBlankMark, problemsOfGrid, scoreMarks } from '../lib/cards.mjs'
import { readChecklist } from '../lib/checklist.mjs'
import { harnessRoot } from '../lib/grade-run.mjs'
import { gridFileProblem, readGridFile } from '../lib/grid-file.mjs'
import { SCRUB_TOKEN } from '../lib/judge-prep.mjs'
import { normalizePhase, phasePathOf } from '../lib/phase.mjs'
import { readReviewFile, reviewFileProblem } from '../lib/review-file.mjs'
import { buildReviewTree } from '../lib/review-tree.mjs'
import { runProtectedRoots } from '../lib/scratch.mjs'
import { DEFAULT_SEED } from '../lib/stats.mjs'
import { loadTargets } from '../lib/targets.mjs'
import { createWorkDir } from '../lib/workdir.mjs'
import { catalogScrubTerms, readTaskManifest, resolveTaskFiles, snapshotDirOf } from './judge.mjs'

const USAGE = `usage: node bin/cards.mjs draw <phase id | phase.json> [--count n] [--seed n]
       node bin/cards.mjs score <phase id | phase.json>

  draw         write cards of the problems that have a probe, from pass 1 of the phase's grids of runs
  score        read marks.json and print how many cards were marked right, each half by itself
  --count n    how many cards to draw (${DEFAULT_CARDS})
  --seed n     the seed of the shuffle (${DEFAULT_SEED})
  --help       print this`

/** Lines shown before and after a problem's line. */
const AROUND = 6

function parseArgs(argv) {
  const options = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help') options.help = true
    else if (arg === '--count' || arg === '--seed') {
      i += 1
      const value = argv[i]
      const number = Number(value)
      if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(number) || (arg === '--count' && number < 1)) {
        throw new Error(`${arg} must be a whole number${arg === '--count' ? ' of at least 1' : ''}, not ${JSON.stringify(value ?? null)}`)
      }
      options[arg.slice(2)] = number
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  if (options.help) return { options }
  const [command, name] = positional
  if (positional.length !== 2 || !['draw', 'score'].includes(command)) throw new Error(USAGE)
  if (command === 'score' && (options.count !== undefined || options.seed !== undefined)) throw new Error('score takes no --count and no --seed')
  return { options, command, name }
}

function phaseOf(root, name) {
  const path = phasePathOf(root, name)
  if (!existsSync(path)) throw new Error(`no phase file at ${path}`)
  const phase = normalizePhase(JSON.parse(readFileSync(path, 'utf8')))
  if (typeof phase.id !== 'string') throw new Error(`${path} has no phase id`)
  return phase
}

const json = value => `${JSON.stringify(value, null, 2)}\n`

function readJson(file, missing) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? `${file} does not exist: ${missing}` : `${file} cannot be read: ${error.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${file} is not JSON: ${error.message}`)
  }
}

/** The grids of runs of a phase. Every one must be usable and complete in pass 1. */
function gridsOf(dir) {
  let names = []
  try {
    names = readdirSync(dir).filter(name => name.endsWith('.json') && !name.endsWith('.listed.json')).sort()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (names.length === 0) throw new Error(`${dir} holds no grid of runs: run bin/grid.mjs first`)
  const problems = []
  const grids = names.map(name => {
    const file = join(dir, name)
    const task = name.slice(0, -'.json'.length)
    const problem = gridFileProblem(file)
    const grid = problem ? null : readGridFile(file)
    const pass = grid?.passes?.['1']
    if (problem) problems.push(`task ${task}: ${problem}`)
    else if (!pass) problems.push(`task ${task}: its grid holds no pass 1`)
    else if (pass.complete !== true) problems.push(`task ${task}: pass 1 of its grid is incomplete: ${pass.reason ?? 'no reason is stored'}`)
    return grid
  })
  if (problems.length) throw new Error(`no card was written:\n  ${problems.join('\n  ')}`)
  return grids
}

function reviewReader(root) {
  return answer => {
    if (typeof answer.dir !== 'string') return undefined
    const dir = resolve(root, answer.dir)
    const problem = reviewFileProblem(dir)
    if (problem) throw new Error(`${answer.id}: ${problem}`)
    return readReviewFile(dir)?.passes['1']
  }
}

// --- the text of a card ------------------------------------------------------------------------

const fold = text => String(text ?? '').replace(/\s+/g, ' ').trim()

/** A block whose fence is longer than any run of backticks in it. */
function fenced(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(match => match[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${text.replace(/\n$/, '')}\n${fence}`
}

function linesAround(text, line) {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const from = Math.max(1, line - AROUND)
  const shown = lines.slice(from - 1, line + AROUND)
  return shown.map((content, i) => `${from + i === line ? '>' : ' '} ${String(from + i).padStart(5)}  ${content}`).join('\n')
}

function cardText({ card, drawn, tree, checklist, hide }) {
  const { entry } = drawn
  const scrub = text => hide(tree.scrub(String(text)))
  const item = entry.item === undefined ? null : checklist().items.find(one => one.id === entry.item)
  const basis = item ? item.basis : entry.basis
  const { path, line } = entry.place
  const file = Object.hasOwn(tree.files, path) ? tree.files[path] : null
  const place = `\`${scrub(path)}\`${line === null ? ' (something is missing)' : `, line ${line}`}`
  return [
    `## Card ${card} (task ${drawn.task})`,
    `Claim: ${scrub(fold(entry.claim))}`,
    ...(item ? [`Rule: ${scrub(fold(item.text))}`] : []),
    basis
      ? `Basis (${basis.kind}${basis.path ? `, \`${scrub(basis.path)}\`` : ''}):\n\n${fenced(scrub(basis.quote))}`
      : 'Basis: the checklist holds it no more.',
    `Place: ${place}`,
    ...(file !== null && line !== null ? [fenced(hide(linesAround(file, line)))] : []),
    `Probe, \`${scrub(entry.probe.path)}\`:\n\n${fenced(scrub(entry.probe.text))}`
  ].join('\n\n')
}

/** The cards of the drawn problems, each answer rebuilt once as the blind copy. */
function writeCardTexts({ root, env, phase, grids, drawn }) {
  const targets = loadTargets(root)
  const files = resolveTaskFiles({ root, tasks: drawn.map(one => one.task) })
  const armTerms = [...new Set([...(phase.arms ?? []), ...grids.flatMap(grid => grid.answers.map(answer => answer.arm).filter(Boolean)), ...catalogScrubTerms(root)])]
  const answers = new Map(grids.flatMap(grid => grid.answers.map(answer => [answer.id, answer])))
  // No card may name an answer, whatever a file or a probe holds.
  const ids = [...answers.keys()].sort((a, b) => b.length - a.length)
  const hide = text => ids.reduce((out, id) => out.replaceAll(id, SCRUB_TOKEN), text)

  const checklists = new Map()
  const checklistOf = task => () => {
    if (!checklists.has(task)) {
      const manifest = readTaskManifest(task, root)
      const target = targets[manifest.target]
      checklists.set(task, readChecklist({ dir: join(root, '.cache', 'review', 'checklists'), task, ...files.get(task), snapshotDir: snapshotDirOf(task, root, targets), livingSpecDirs: target.livingSpecDirs ?? [], behaviours: Object.keys(manifest.behaviours ?? {}) }))
    }
    return checklists.get(task)
  }

  const base = join(tmpdir(), 'chronometer-review')
  const work = createWorkDir({ base, protectedRoots: runProtectedRoots({ root, env }) })
  const trees = new Map()
  try {
    return drawn.map((one, i) => {
      if (!trees.has(one.answer)) {
        const target = targets[readTaskManifest(one.task, root)?.target]
        const snapshotDir = snapshotDirOf(one.task, root, targets)
        if (!target || !snapshotDir) throw new Error(`task ${one.task}: its target or its snapshot is not there`)
        const dest = join(work, `answer-${trees.size}`)
        trees.set(one.answer, buildReviewTree({ runDir: resolve(root, answers.get(one.answer).dir), snapshotDir, target, dest, ...files.get(one.task), armTerms }))
        rmSync(dest, { recursive: true, force: true })
      }
      return cardText({ card: i + 1, drawn: one, tree: trees.get(one.answer), checklist: checklistOf(one.task), hide })
    })
  } finally {
    rmSync(work, { recursive: true, force: true })
    try {
      rmdirSync(base)
    } catch {
      // a review is using it
    }
  }
}

// --- the commands ------------------------------------------------------------------------------

const INTRO = `# Cards

Read each card and give it one mark in marks.json: "real" when the answer has the problem, "not-real", or "unsure".`

function draw({ root, env, phase, options, log }) {
  const results = join(root, 'results', phase.id)
  const grids = gridsOf(join(results, 'grid'))
  const reviewOf = reviewReader(root)
  const pool = grids.flatMap(grid => problemsOfGrid(grid, reviewOf))
  if (pool.length === 0) throw new Error('no card was written: the grids hold no problem with a probe')
  const seed = options.seed ?? DEFAULT_SEED
  const drawn = chooseCards(pool, { count: options.count ?? DEFAULT_CARDS, seed })
  const text = `${[INTRO, ...writeCardTexts({ root, env, phase, grids, drawn })].join('\n\n')}\n`
  const cards = drawn.map(({ task, answer, arm, problem, status, mark, counted }, i) => ({ card: i + 1, task, answer, arm, problem, status, mark, counted }))
  const key = json({ seed, cards })

  const dir = join(results, 'cards')
  const marksFile = join(dir, 'marks.json')
  let kept = false
  if (existsSync(marksFile) && Object.values(readJson(marksFile, 'draw first') ?? {}).some(mark => !isBlankMark(mark))) {
    const same = [['cards.md', text], ['key.json', key]].every(([name, wanted]) => existsSync(join(dir, name)) && readFileSync(join(dir, name), 'utf8') === wanted)
    if (!same) throw new Error(`no card was written: ${marksFile} holds marks of other cards; move it away first`)
    kept = true
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'cards.md'), text)
  writeFileSync(join(dir, 'key.json'), key)
  if (!kept) writeFileSync(marksFile, json(Object.fromEntries(cards.map(({ card }) => [card, '']))))
  // A score of earlier cards says nothing of these.
  if (!kept) rmSync(join(dir, 'score.json'), { force: true })

  const half = counted => `${cards.filter(card => card.counted === counted).length} of ${pool.filter(problem => problem.counted === counted).length}`
  log(`${cards.length} cards in ${join(dir, 'cards.md')}: ${half(true)} problems that the grid counts and ${half(false)} that it does not`)
}

function score({ root, phase, log }) {
  const dir = join(root, 'results', phase.id, 'cards')
  const { cards } = readJson(join(dir, 'key.json'), 'draw first')
  const marks = readJson(join(dir, 'marks.json'), 'draw first')
  if (marks === null || typeof marks !== 'object' || Array.isArray(marks)) throw new Error('marks.json does not hold a JSON object')
  const known = new Set(cards.map(({ card }) => String(card)))
  const problems = Object.entries(marks).flatMap(([card, mark]) => {
    if (!known.has(card)) return [`there is no card ${card}`]
    return isBlankMark(mark) || MARK_VALUES.includes(mark) ? [] : [`card ${card}: ${JSON.stringify(mark)} is none of ${MARK_VALUES.join(', ')}`]
  })
  if (problems.length) throw new Error(`nothing was stored:\n  ${problems.join('\n  ')}`)
  const figures = scoreMarks(cards, marks)
  writeFileSync(join(dir, 'score.json'), json(figures))
  const { counted, notCounted } = figures
  log(`counted: ${counted.real} of ${counted.real + counted.notReal} real, ${counted.unsure} unsure`)
  log(`not counted: ${notCounted.notReal} of ${notCounted.real + notCounted.notReal} not-real, ${notCounted.unsure} unsure`)
}

/** Run the command line and return the exit code. */
export function main(argv, { env = process.env, log = console.log, warn = console.error } = {}) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    warn(error.message)
    return 2
  }
  if (parsed.options.help) {
    log(USAGE)
    return 0
  }
  try {
    const root = harnessRoot(env)
    const run = parsed.command === 'draw' ? draw : score
    run({ root, env, phase: phaseOf(root, parsed.name), options: parsed.options, log })
    return 0
  } catch (error) {
    warn(error.message)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
