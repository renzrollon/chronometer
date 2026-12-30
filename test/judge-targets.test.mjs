// Task 2.4 of three-way-comparison: the target-aware judge (spec: judged-grading; design D20, D29, D31).
//
// Every scenario of the delta spec has a test here. The fixtures are hand-written: the instruction
// file of the second target carries a section that prescribes a workflow, and no prompt may hold it.
// Nothing here calls a model.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => import(new URL(`../${rel}`, import.meta.url));

const DIMENSIONS = ['language', 'architecture', 'qa', 'technical-lead', 'domain', 'design'];
const ARM_WORDS = /superpowers|interlock|speckit|spec-kit|pstack|mattpocock|openspec|poteto/i;

const KETTLE_MD = [
  '# kettle',
  '',
  '## Commands',
  '',
  '- KETTLE-COMMANDS-CANARY npm test',
  '',
  '## Conventions',
  '',
  '- KETTLE-CONVENTIONS-CANARY: money is integer pence',
  '- domain errors are classes',
  '',
].join('\n');

const GRIDDLE_MD = [
  '# The App Title',
  '',
  'GRIDDLE-INTRO-CANARY a paragraph before any section.',
  '',
  '## Hard boundaries',
  '',
  '- GRIDDLE-BOUNDARY-CANARY synthetic data only',
  '',
  '## Workflow (a spec-first loop)',
  '',
  '- WORKFLOW-CANARY work spec-first: run /spec-tool propose, then /spec-tool apply',
  '',
  '### Spec conventions',
  '',
  '- WORKFLOW-SUB-CANARY every change has a proposal',
  '',
  '## Design system (Material Design 3)',
  '',
  '- GRIDDLE-DESIGN-CANARY colour comes from tokens',
  '',
  '```sh',
  '# a comment inside a fence is not a heading',
  'echo token',
  '```',
  '',
  '## Testing',
  '',
  '- TESTING-CANARY run /test-tool',
  '',
  '## Commits',
  '',
  '- COMMITS-CANARY one commit per step',
  '',
].join('\n');

const diffOf = (id) => `diff --git a/src/f.mjs b/src/f.mjs\n--- /dev/null\n+++ b/src/f.mjs\n@@ -0,0 +1 @@\n+// DIFF-${id.replace(/\W/g, '')}\n`;

function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrono-judge-targets-'));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };
  const task = (id, target, snapshot) => {
    write(`tasks/${id}/brief.md`, `# ${id}\n\nThe brief of ${id}.\n`);
    write(`tasks/${id}/contract.md`, `# ${id}\n\n- The contract of ${id}.\n`);
    return write(`tasks/${id}/task.json`, JSON.stringify({ task: id, target, snapshot }));
  };
  const snapshot = (target, id, md) => write(`.cache/${target}/snapshots/${id}/CLAUDE.md`, md);
  return { dir, write, task, snapshot };
}

/** Scored ledger rows, each with a stored diff under `runs/s/<task>/<arm>/<rep>/` of the fixture root. */
function ledgerRows(root, phase, tasks, arms, reps) {
  return tasks.flatMap((task) =>
    arms.flatMap((arm) =>
      Array.from({ length: reps }, (_, i) => {
        root.write(`runs/s/${task}/${arm}/${i + 1}/diff.patch`, diffOf(`${task}-${arm}-${i + 1}`));
        return { phase, runId: `${task}-${arm}-${i + 1}`, task, arm, rep: i + 1, stamp: 's', status: 'ok', modelUsage: { 'claude-opus-5-5': {} } };
      })
    )
  );
}
const writeLedger = (root, rows) => root.write('results/runs.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');

function runJudge(root, args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'bin', 'judge.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, CHRONOMETER_ROOT: root },
  });
}

describe('judge: stripped diffs hide the living specs (D31)', () => {
  let prep;
  before(async () => {
    prep = await load('lib/judge-prep.mjs');
  });

  const diff = [
    'diff --git a/openspec/specs/menu/spec.md b/openspec/specs/menu/spec.md',
    '--- a/openspec/specs/menu/spec.md',
    '+++ b/openspec/specs/menu/spec.md',
    '@@ -1 +1,2 @@',
    ' # menu',
    '+LIVING-SPEC-CANARY',
    'diff --git a/src/menu.mjs b/src/menu.mjs',
    '--- /dev/null',
    '+++ b/src/menu.mjs',
    '@@ -0,0 +1 @@',
    '+export const menu = []',
    'diff --git a/openspec/specs/old/spec.md b/openspec/specs/old/spec.md',
    'deleted file mode 100644',
    '--- a/openspec/specs/old/spec.md',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-DELETED-SPEC-CANARY',
    'diff --git a/package.json b/package.json',
    '--- a/package.json',
    '+++ b/package.json',
    '@@ -1,3 +1,3 @@',
    ' {',
    '-  "version": "1.0.0"',
    '+  "version": "1.0.1"',
    ' }',
    '',
  ].join('\n');

  it('sends the hunks of src/menu.mjs and no line of a living spec, edited or deleted', () => {
    const stripped = prep.stripArtifactHunks(diff);
    assert.ok(stripped.includes('diff --git a/src/menu.mjs b/src/menu.mjs'));
    assert.ok(stripped.includes('+export const menu = []'));
    for (const gone of ['LIVING-SPEC-CANARY', 'DELETED-SPEC-CANARY', 'openspec/specs']) assert.ok(!stripped.includes(gone), `${gone} is stripped`);
  });

  it('keeps a version bump in a package.json', () => {
    const stripped = prep.stripArtifactHunks(diff);
    assert.ok(stripped.includes('+  "version": "1.0.1"'));
  });

  it('leaves the canonical artifact list alone, so the scope criterion still counts a spec edit', async () => {
    const { isArtifactPath } = await load('lib/artifact-paths.mjs');
    assert.equal(isArtifactPath('openspec/specs/menu/spec.md'), false);
    assert.equal(isArtifactPath('openspec/changes/x/tasks.md'), true);
  });

  it('scrubs an arm name in a diff, whatever the case', () => {
    const text = prep.prepareDiff('diff --git a/src/a.mjs b/src/a.mjs\n--- /dev/null\n+++ b/src/a.mjs\n@@ -0,0 +1 @@\n+// per superpowers plan step 3\n');
    assert.doesNotMatch(text, /superpowers/i);
  });
});

describe('judge: reading the sections a target names', () => {
  let rubric;
  before(async () => {
    rubric = await load('judge/rubric.mjs');
  });

  const sections = [
    { name: 'Hard boundaries', heading: /^Hard boundaries$/i },
    { name: 'Design system', heading: /^Design system\b/i },
  ];

  it('returns the named sections with their headings, a sub-heading included, and nothing else', () => {
    const { text, problems } = rubric.readSections(GRIDDLE_MD, sections);
    assert.deepEqual(problems, []);
    assert.match(text, /^## Hard boundaries/);
    assert.ok(text.includes('GRIDDLE-BOUNDARY-CANARY'));
    assert.ok(text.includes('## Design system (Material Design 3)'));
    assert.ok(text.includes('GRIDDLE-DESIGN-CANARY'));
    for (const absent of ['WORKFLOW-CANARY', 'WORKFLOW-SUB-CANARY', 'TESTING-CANARY', 'COMMITS-CANARY', 'GRIDDLE-INTRO-CANARY', 'The App Title']) {
      assert.ok(!text.includes(absent), `${absent} is not quoted`);
    }
  });

  it('does not end a section at a # line inside a code fence', () => {
    const { text } = rubric.readSections(GRIDDLE_MD, [sections[1]]);
    assert.ok(text.includes('echo token'));
  });

  it('names a missing section and an empty one', () => {
    const missing = rubric.readSections('# T\n\n## Hard boundaries\n\n- a rule\n', sections);
    assert.deepEqual(missing.problems, [{ section: 'Design system', reason: 'missing' }]);
    const empty = rubric.readSections('# T\n\n## Hard boundaries\n\n## Design system\n\n- rule\n', sections);
    assert.deepEqual(empty.problems, [{ section: 'Hard boundaries', reason: 'empty' }]);
  });

  it('treats a snapshot with no instruction file as missing every section', () => {
    const { dir } = makeRoot();
    try {
      assert.deepEqual(rubric.loadConventions(dir, sections).problems.map((p) => p.section), ['Hard boundaries', 'Design system']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('describes the code in the target\'s own words', () => {
    const [first] = rubric.judgeRules('a TypeScript web application');
    assert.match(first, /^You are judging a code change to a TypeScript web application\./);
    assert.throws(() => rubric.judgeRules(''), /one-line description/);
  });
});

describe('judge: the rules modules export their facts', () => {
  it('kettle names its Conventions section and its description', async () => {
    const { JUDGE_FACTS } = await load('targets/kettle/rules.mjs');
    const { readSections } = await load('judge/rubric.mjs');
    assert.equal(JUDGE_FACTS.description, 'a small Node.js service');
    const read = readSections(KETTLE_MD, JUDGE_FACTS.sections);
    assert.deepEqual(read.problems, []);
    assert.ok(read.text.includes('KETTLE-CONVENTIONS-CANARY'));
    assert.ok(!read.text.includes('KETTLE-COMMANDS-CANARY'));
  });

  it('griddle names its two sections, quotes no workflow section and gives its own description', async () => {
    const { JUDGE_FACTS } = await load('targets/griddle/rules.mjs');
    const kettle = (await load('targets/kettle/rules.mjs')).JUDGE_FACTS;
    const { readSections } = await load('judge/rubric.mjs');
    assert.deepEqual(JUDGE_FACTS.sections.map((s) => s.name), ['Hard boundaries', 'Design system']);
    assert.notEqual(JUDGE_FACTS.description, kettle.description);
    assert.ok(!JUDGE_FACTS.description.includes('\n'), 'one line');
    assert.doesNotMatch(JUDGE_FACTS.description, ARM_WORDS);
    const read = readSections(GRIDDLE_MD, JUDGE_FACTS.sections);
    assert.deepEqual(read.problems, []);
    assert.ok(read.text.includes('GRIDDLE-BOUNDARY-CANARY') && read.text.includes('GRIDDLE-DESIGN-CANARY'));
    assert.ok(!read.text.includes('WORKFLOW-CANARY'));
  });

  it('does not track the file title or the text of any section (D29)', () => {
    const source = fs.readFileSync(path.join(ROOT, 'targets/griddle/rules.mjs'), 'utf8');
    assert.ok(!source.includes('The App Title'));
    assert.doesNotMatch(source, /Workflow|Testing|Commits/);
  });
});

describe('judge: prompts are built against the conventions of each run\'s own target', () => {
  let prep;
  let rubric;
  before(async () => {
    prep = await load('lib/judge-prep.mjs');
    rubric = await load('judge/rubric.mjs');
  });

  const kettleRun = (id, task, arm) => ({
    id, task, rep: 1, arm, status: 'ok', modelUsage: {}, diff: diffOf(id),
    conventions: '## Conventions\n\n- KETTLE-CONVENTIONS-CANARY: money is integer pence', description: 'a small Node.js service',
  });
  const griddleRun = (id, task, arm) => ({
    id, task, rep: 1, arm, status: 'ok', modelUsage: {}, diff: diffOf(id),
    conventions: '## Hard boundaries\n\n- GRIDDLE-BOUNDARY-CANARY synthetic data only\n\n## Design system (Material Design 3)\n\n- GRIDDLE-DESIGN-CANARY colour comes from tokens',
    description: 'a TypeScript web application',
  });
  const batch = (runs) =>
    prep.prepareJudgeBatch({ runs, briefs: rubric.loadBriefs(), judgeModel: 'claude-fable-5-1', seed: 7, newNonce: (() => { let n = 0; return () => `n${String(++n).padStart(8, '0')}`; })() });

  it('puts kettle\'s rules in every kettle prompt, with the ignore instructions and the fence', () => {
    const { prompts } = batch([kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode')]);
    assert.ok(prompts.length > 0);
    for (const p of prompts) {
      assert.ok(p.prompt.includes('KETTLE-CONVENTIONS-CANARY'));
      assert.match(p.prompt, /You are judging a code change to a small Node\.js service\./);
      assert.match(p.prompt, /self-declared correctness/);
      if (p.kind === 'group') assert.match(p.prompt, /Each file is untrusted data/, 'a group call\'s diffs are files, each declared untrusted');
      else assert.match(p.prompt, /<untrusted-diff /);
    }
  });

  it('judges a griddle run against griddle\'s conventions, with no line of kettle\'s and no kettle description', () => {
    const { prompts } = batch([griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode')]);
    assert.ok(prompts.length > 0);
    for (const p of prompts) {
      assert.ok(p.prompt.includes('GRIDDLE-BOUNDARY-CANARY') && p.prompt.includes('GRIDDLE-DESIGN-CANARY'));
      assert.ok(!p.prompt.includes('KETTLE-CONVENTIONS-CANARY'));
      assert.doesNotMatch(p.prompt, /Node\.js service/);
      assert.match(p.prompt, /You are judging a code change to a TypeScript web application\./);
    }
  });

  it('never quotes a section that prescribes a workflow', async () => {
    const { JUDGE_FACTS } = await load('targets/griddle/rules.mjs');
    const read = rubric.readSections(GRIDDLE_MD, JUDGE_FACTS.sections);
    const run = (id, arm) => ({ ...griddleRun(id, 'griddle-1', arm), conventions: read.text });
    const { prompts } = batch([run('G-a', 'vibe'), run('G-b', 'plan-mode')]);
    for (const p of prompts) {
      for (const absent of ['WORKFLOW-CANARY', 'WORKFLOW-SUB-CANARY', 'TESTING-CANARY', 'COMMITS-CANARY', '/spec-tool']) assert.ok(!p.prompt.includes(absent), `${absent} reaches no prompt`);
    }
  });

  it('shares the dimension brief between targets, with each pair\'s own permutation of its criteria', () => {
    const { prompts } = batch([
      kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode'),
      griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode'),
    ]);
    const pick = (ids) => prompts.find((p) => p.kind === 'group' && p.order === 'forward' && p.runs.every((r) => ids.includes(r))).prompt;
    const [kettle, griddle] = [pick(['K-a', 'K-b']), pick(['G-a', 'G-b'])];
    const brief = rubric.splitBrief(rubric.loadBriefs().qa);
    for (const text of [kettle, griddle]) {
      assert.ok(text.includes(prep.scrubText(brief.intro)));
      for (const criterion of brief.criteria) assert.ok(text.includes(prep.scrubText(criterion)), 'every criterion of the shared brief is present');
    }
    const orderOf = (text) => brief.criteria.map((c) => text.indexOf(prep.scrubText(c)));
    const rank = (list) => list.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).map(([, i]) => i);
    assert.notDeepEqual(rank(orderOf(kettle)), rank(orderOf(griddle)), 'the permutation is seeded by the pair, so the two pairs differ');
  });

  it('refuses a run with no conventions rather than borrowing another target\'s', () => {
    const run = { ...kettleRun('K-a', 'T1', 'vibe'), conventions: undefined };
    assert.throws(() => batch([run, kettleRun('K-b', 'T1', 'plan-mode')]), /no conventions for run K-a/);
    const bare = { ...kettleRun('K-a', 'T1', 'vibe'), description: undefined };
    assert.throws(() => batch([bare, kettleRun('K-b', 'T1', 'plan-mode')]), /no description of the code for run K-a/);
  });

  it('builds a phase of two targets into pairs that never hold two tasks, each with its own rules', () => {
    const runs = [
      kettleRun('K-a', 'T1', 'vibe'), kettleRun('K-b', 'T1', 'plan-mode'),
      griddleRun('G-a', 'griddle-1', 'vibe'), griddleRun('G-b', 'griddle-1', 'plan-mode'),
    ];
    const { pairs, prompts } = batch(runs);
    assert.equal(pairs.length, 2);
    for (const pair of pairs) assert.equal(new Set(pair.runs.map((id) => runs.find((r) => r.id === id).task)).size, 1);
    const group = prompts.filter((p) => p.kind === 'group');
    assert.equal(group.length, 4);
    for (const p of group) {
      const own = p.task === 'T1' ? 'KETTLE-CONVENTIONS-CANARY' : 'GRIDDLE-DESIGN-CANARY';
      const other = p.task === 'T1' ? 'GRIDDLE-DESIGN-CANARY' : 'KETTLE-CONVENTIONS-CANARY';
      assert.ok(p.prompt.includes(own) && !p.prompt.includes(other));
    }
    for (const p of prompts) assert.doesNotMatch(p.prompt, ARM_WORDS);
  });
});

describe('judge: facts and refusals under the harness root', () => {
  let judge;
  const roots = [];
  before(async () => {
    judge = await load('bin/judge.mjs');
  });
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const fresh = () => {
    const made = makeRoot();
    roots.push(made.dir);
    return made;
  };

  it('reads each task\'s conventions from its own snapshot under the root, not from this repository', async () => {
    const r = fresh();
    r.task('F1', 'kettle', 'fx-a');
    r.task('F2', 'kettle', 'fx-b');
    r.task('griddle-1', 'griddle', 'fx-g');
    r.snapshot('kettle', 'fx-a', KETTLE_MD);
    r.snapshot('kettle', 'fx-b', KETTLE_MD.replace('KETTLE-CONVENTIONS-CANARY', 'SECOND-TASK-CANARY'));
    r.snapshot('griddle', 'fx-g', GRIDDLE_MD);
    const facts = await judge.resolveJudgeFacts({ root: r.dir, tasks: ['F1', 'F2', 'griddle-1', 'F1'] });
    assert.ok(facts.get('F1').facts.conventions.includes('KETTLE-CONVENTIONS-CANARY'));
    assert.ok(facts.get('F2').facts.conventions.includes('SECOND-TASK-CANARY'));
    assert.equal(facts.get('F1').facts.description, 'a small Node.js service');
    const griddle = facts.get('griddle-1');
    assert.equal(griddle.target, 'griddle');
    assert.ok(griddle.facts.conventions.includes('GRIDDLE-BOUNDARY-CANARY') && griddle.facts.conventions.includes('GRIDDLE-DESIGN-CANARY'));
    assert.ok(!griddle.facts.conventions.includes('WORKFLOW-CANARY'));
    assert.ok(!griddle.facts.conventions.includes('KETTLE-CONVENTIONS-CANARY'));
  });

  it('gives a target with no judge facts none, and does not need its snapshot', async () => {
    const r = fresh();
    r.task('X1', 'kettle', 'not-built');
    const facts = await judge.resolveJudgeFacts({ root: r.dir, tasks: ['X1', 'no-such-task'], rulesOf: async () => ({}) });
    assert.deepEqual(facts.get('X1'), { target: 'kettle', facts: null });
    assert.deepEqual(facts.get('no-such-task'), { target: null, facts: null });
  });

  it('refuses when the snapshot of a listed task is not built, naming the task and the command that builds it', async () => {
    const r = fresh();
    r.task('griddle-3', 'griddle', 'fx-missing');
    await assert.rejects(
      judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-3'] }),
      (error) => /griddle-3/.test(error.message) && error.message.includes('node bin/tasks.mjs oracle griddle-3') && /not built/.test(error.message)
    );
  });

  it('refuses when a section the target names is missing from one snapshot, naming the task and the section', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-ok');
    r.task('griddle-2', 'griddle', 'fx-short');
    r.snapshot('griddle', 'fx-ok', GRIDDLE_MD);
    r.snapshot('griddle', 'fx-short', GRIDDLE_MD.replace('## Design system (Material Design 3)', '## Styling'));
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1', 'griddle-2'] }), (error) => {
      assert.match(error.message, /task griddle-2: the section "Design system" is missing/);
      assert.doesNotMatch(error.message, /griddle-1/);
      return true;
    });
  });

  it('refuses when a named section is empty in a snapshot', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-empty');
    r.snapshot('griddle', 'fx-empty', '# T\n\n## Hard boundaries\n\n## Design system\n\n- a rule\n');
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1'] }), /task griddle-1: the section "Hard boundaries" is empty/);
  });

  it('names every problem at once', async () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-none');
    r.task('F1', 'kettle', 'fx-nokettle');
    r.snapshot('kettle', 'fx-nokettle', '# kettle\n\n## Commands\n\n- x\n');
    await assert.rejects(judge.resolveJudgeFacts({ root: r.dir, tasks: ['griddle-1', 'F1'] }), (error) => {
      assert.match(error.message, /griddle-1/);
      assert.match(error.message, /task F1: the section "Conventions" is missing/);
      return true;
    });
  });
});

describe('judge: the command line', () => {
  const roots = [];
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const fresh = () => {
    const made = makeRoot();
    roots.push(made.dir);
    return made;
  };
  const arms = ['vibe', 'plan-mode', 'openspec', 'interlock'];

  function threeWayRoot() {
    const r = fresh();
    const tasks = Array.from({ length: 9 }, (_, i) => `W${i + 1}`);
    for (const task of tasks) r.task(task, 'kettle', 'fx');
    r.snapshot('kettle', 'fx', KETTLE_MD);
    r.write('phases/three-way.json', JSON.stringify({ id: 'three-way' }));
    const rows = ledgerRows(r, 'three-way', tasks, arms, 3);
    writeLedger(r, rows);
    return { ...r, rows };
  }

  it('judges 108 scored runs of 9 tasks with 18 group calls, two per task over each arm\'s latest run, and sends nothing', () => {
    const r = threeWayRoot();
    assert.equal(r.rows.length, 108);
    const run = runJudge(r.dir, ['three-way', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^dry run: 9 groups, 54 pairs, \{"group":18\} calls, 0 runs set aside, 72 earlier runs superseded; nothing was sent/);
  });

  it('judges kettle and a second target in one phase, listing the run of a target that gives no conventions', () => {
    const r = fresh();
    r.task('F1', 'kettle', 'fx');
    r.task('griddle-1', 'griddle', 'fxg');
    r.task('Z1', 'zzz-target', 'fxz');
    r.snapshot('kettle', 'fx', KETTLE_MD);
    r.snapshot('griddle', 'fxg', GRIDDLE_MD);
    r.write('phases/mixed.json', JSON.stringify({ id: 'mixed' }));
    writeLedger(r, ledgerRows(r, 'mixed', ['F1', 'griddle-1', 'Z1'], ['vibe', 'plan-mode'], 1));
    const run = runJudge(r.dir, ['mixed', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    // Two judged tasks, one pair each: 2 groups, 4 group calls.
    assert.match(run.stdout, /^dry run: 2 groups, 2 pairs, \{"group":4\} calls, 0 runs set aside, 0 earlier runs superseded; nothing was sent; not judged: /);
    assert.match(run.stdout, /Z1-vibe-1 \(target zzz-target gives the judge no conventions\)/);
    assert.match(run.stdout, /Z1-plan-mode-1 \(target zzz-target gives the judge no conventions\)/);
    const [notJudgedLine, judgedLine] = run.stdout.trim().split('\n');
    assert.doesNotMatch(notJudgedLine, /F1-|griddle-1-/);
    assert.equal(judgedLine, 'judged: F1: F1-plan-mode-1, F1-vibe-1; griddle-1: griddle-1-plan-mode-1, griddle-1-vibe-1');
  });

  it('reads the phase, tasks, snapshots and ledger of another harness root and none of this repository\'s', () => {
    const r = fresh();
    // A task id and a ledger that exist only under the fixture root.
    r.task('only-here', 'kettle', 'only-snap');
    r.snapshot('kettle', 'only-snap', KETTLE_MD);
    r.write('phases/elsewhere.json', JSON.stringify({ id: 'elsewhere' }));
    writeLedger(r, ledgerRows(r, 'elsewhere', ['only-here'], ['vibe', 'plan-mode'], 1));
    const run = runJudge(r.dir, ['elsewhere', '--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^dry run: 1 groups, 1 pairs, \{"group":2\} calls/);
    assert.ok(!fs.existsSync(path.join(ROOT, 'results', 'judge-elsewhere.json')));
  });

  it('refuses before any call, a dry run included, when the snapshot of a listed task is not built', () => {
    const r = fresh();
    r.task('griddle-3', 'griddle', 'never-built');
    r.write('phases/p.json', JSON.stringify({ id: 'p' }));
    writeLedger(r, ledgerRows(r, 'p', ['griddle-3'], ['vibe', 'plan-mode'], 1));
    for (const args of [['p', '--dry-run'], ['p']]) {
      const run = runJudge(r.dir, args);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /griddle-3/);
      assert.match(run.stderr, /node bin\/tasks\.mjs oracle griddle-3/);
      assert.match(run.stderr, /^the judge refuses to start, before any call/, 'it stops before it looks for the claude command');
      assert.equal(run.stdout, '');
    }
    assert.ok(!fs.existsSync(path.join(r.dir, 'results', 'judge-p.json')));
  });

  it('refuses before any call when a section the target names is missing in a snapshot', () => {
    const r = fresh();
    r.task('griddle-1', 'griddle', 'fx-ok');
    r.task('griddle-2', 'griddle', 'fx-short');
    r.snapshot('griddle', 'fx-ok', GRIDDLE_MD);
    r.snapshot('griddle', 'fx-short', GRIDDLE_MD.replace('## Hard boundaries', '## Limits'));
    r.write('phases/p.json', JSON.stringify({ id: 'p' }));
    writeLedger(r, ledgerRows(r, 'p', ['griddle-1', 'griddle-2'], ['vibe', 'plan-mode'], 1));
    for (const args of [['p', '--dry-run'], ['p']]) {
      const run = runJudge(r.dir, args);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /task griddle-2: the section "Hard boundaries" is missing/);
    }
  });

  it('no longer takes --snapshot, and no longer names a judged target', async () => {
    const r = threeWayRoot();
    const run = runJudge(r.dir, ['three-way', '--dry-run', '--snapshot', r.dir]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /unknown option --snapshot/);
    const judge = await load('bin/judge.mjs');
    assert.equal('JUDGED_TARGET' in judge, false);
    const source = fs.readFileSync(path.join(ROOT, 'bin/judge.mjs'), 'utf8');
    assert.doesNotMatch(source, /JUDGED_TARGET|--snapshot/);
  });

  it('keeps the protected roots of the driver, and reads its root as the driver does', () => {
    const source = fs.readFileSync(path.join(ROOT, 'bin/judge.mjs'), 'utf8');
    assert.match(source, /runProtectedRoots\(\{ root, env \}\)/);
    assert.match(source, /harnessRoot\(env\)/);
    assert.doesNotMatch(source, /protectedRoots\(\{ repoRoot: ROOT/);
  });
});

// ---------------------------------------------------------------------------------------------
// Task 4.3 of measure-code-quality: the task files, the originals, the reasons and the unmet lists,
// and the judge file of schema 2 (spec: judged-grading). A fake `claude` answers every call; it logs
// what it was given (its arguments, the files in its working directory, the prompt) to calls.jsonl
// and answers from fake/config.json, because the child environment of the judge is cleaned.
// ---------------------------------------------------------------------------------------------

const FAKE_CLAUDE = (execPath) => `#!${execPath}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const prompt = fs.readFileSync(0, 'utf8');
const files = {};
const walk = (dir, base = '') => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
    else files[rel] = fs.readFileSync(path.join(dir, entry.name), 'utf8').slice(0, 4000);
  }
};
walk(process.cwd());
fs.appendFileSync(path.join(here, 'calls.jsonl'), JSON.stringify({ args, files, prompt }) + '\\n');
if (config.sleepMs) await new Promise((r) => setTimeout(r, config.sleepMs));
const nonce = /"nonce": "([^"]+)"/.exec(prompt)[1];
const DIMS = ['language', 'architecture', 'qa', 'technical-lead', 'domain', 'design'];
const envelope = (result) => ({ type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: 0.5 });
if (config.turns === 'max') {
  console.log(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 99, total_cost_usd: 0.25 }));
  process.exit(0);
}
const labels = Object.keys(files).filter((n) => /^[A-Z]\\.diff$/.test(n)).map((n) => n[0]);
const reasonFor = (dimension) => {
  const given = config.reasonByDimension ?? {};
  if (Object.hasOwn(given, dimension)) return given[dimension];
  return { text: 'a reason for ' + dimension, file: 'src/inventory.mjs', line: 7 };
};
let block;
if (labels.length) {
  const scoreOf = (label) => 8 - 2 * labels.indexOf(label);
  const reasons = {};
  for (const d of DIMS) {
    const reason = reasonFor(d);
    if (reason !== null) reasons[d] = Object.fromEntries(labels.map((l) => [l, reason]));
  }
  block = {
    nonce,
    scores: Object.fromEntries(DIMS.map((d) => [d, Object.fromEntries(labels.map((l) => [l, scoreOf(l)]))])),
    verdicts: Object.fromEntries(labels.map((l) => [l, 'merge'])),
    reasons,
    ...(config.unmetOmit ? {} : { unmet: Object.fromEntries(labels.map((l) => [l, (config.unmetByLabel ?? {})[l] ?? []])) }),
  };
} else if (files['change.diff'] !== undefined) {
  const reasons = {};
  for (const d of DIMS) {
    const reason = reasonFor(d);
    if (reason !== null) reasons[d] = reason;
  }
  block = {
    nonce,
    scores: Object.fromEntries(DIMS.map((d) => [d, 6])),
    verdict: 'merge-after-changes',
    reasons,
    ...(config.unmetOmit ? {} : { unmet: config.unmetAbsolute ?? [] }),
  };
} else {
  block = { nonce, events: [] };
}
let body = JSON.stringify(block);
if (config.slip === 'brace') body = body.replace('}},"unmet":', '},"unmet":');
if (config.slip === 'cut') body = body.slice(0, -40);
// A reply that carries the nonce and the verdicts and no score, for the first config.scoreless calls.
const callNumber = fs.readFileSync(path.join(here, 'calls.jsonl'), 'utf8').trim().split('\\n').length;
if (callNumber <= (config.scoreless ?? 0)) body = JSON.stringify({ ...JSON.parse(body), scores: {} });
if (callNumber <= (config.verdictless ?? 0)) body = JSON.stringify({ ...JSON.parse(body), verdicts: null });
console.log(JSON.stringify(envelope('done\\n\`\`\`json\\n' + body + '\\n\`\`\`')));
`;

// Line numbers of this diff file as the Read tool shows them: 5 is context (line 40 at HEAD),
// 6 is the removed line 41, 7 is the added line 41, and 1 to 4 are header lines.
const inventoryHunk = (id) => [
  'diff --git a/src/inventory.mjs b/src/inventory.mjs',
  '--- a/src/inventory.mjs',
  '+++ b/src/inventory.mjs',
  '@@ -40,3 +40,3 @@',
  ' keep40',
  '-old41',
  `+new41 // ${id.replace(/\W/g, '')}`,
  ' keep42',
];
const addedHunk = (path_) => [`diff --git a/${path_} b/${path_}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path_}`, '@@ -0,0 +1 @@', '+export const sheet = 1'];
const editHunk = (path_) => [`diff --git a/${path_} b/${path_}`, `--- a/${path_}`, `+++ b/${path_}`, '@@ -1 +1 @@', '-x', '+y'];
const claudeHunk = ['diff --git a/CLAUDE.md b/CLAUDE.md', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -1,2 +1,3 @@', ' # kettle', ' ', '+ARM-TEXT-CANARY work spec-first'];
const lockHunk = editHunk('package-lock.json');
const specHunk = ['diff --git a/openspec/specs/menu/spec.md b/openspec/specs/menu/spec.md', '--- a/openspec/specs/menu/spec.md', '+++ b/openspec/specs/menu/spec.md', '@@ -1 +1,2 @@', ' # menu', '+LIVING-SPEC-CANARY'];
const diffText = (...hunks) => hunks.flat().join('\n') + '\n';

/**
 * A fixture root with a fake `claude`. Tasks are all of target kettle over one snapshot that holds
 * `snapshotFiles`. `diffFor(task, arm)` gives each run's diff.
 */
function judgeScenario({ tasks = ['T5'], arms = ['vibe', 'plan-mode'], reps = 1, diffFor, snapshotFiles = {}, brief, contract, config = {} } = {}) {
  const root = makeRoot();
  for (const task of tasks) root.task(task, 'kettle', 'fx');
  root.snapshot('kettle', 'fx', KETTLE_MD);
  for (const [name, text] of Object.entries({ 'src/inventory.mjs': 'keep40\nold41\nkeep42\n', ...snapshotFiles })) root.write(`.cache/kettle/snapshots/fx/${name}`, text);
  if (brief !== undefined) for (const task of tasks) root.write(`tasks/${task}/brief.md`, brief);
  if (contract !== undefined) for (const task of tasks) root.write(`tasks/${task}/contract.md`, contract);
  root.write('phases/p.json', JSON.stringify({ id: 'p', cli: '9.9.9' }));
  const rows = tasks.flatMap((task) =>
    arms.flatMap((arm) =>
      Array.from({ length: reps }, (_, i) => {
        const dir = `runs/s/${task}/${arm}/${i + 1}`;
        root.write(`${dir}/diff.patch`, diffFor ? diffFor(task, arm) : diffText(inventoryHunk(`${task}-${arm}`)));
        return { phase: 'p', runId: `${task}-${arm}-${i + 1}`, task, arm, rep: i + 1, stamp: 's', status: 'ok', modelUsage: { 'claude-opus-5-5': {} } };
      })
    )
  );
  writeLedger(root, rows);
  root.write('fake/claude', FAKE_CLAUDE(process.execPath));
  fs.chmodSync(path.join(root.dir, 'fake', 'claude'), 0o755);
  root.write('fake/config.json', JSON.stringify(config));
  const api = {
    ...root,
    rows,
    runDir: (task, arm, rep = 1) => path.join(root.dir, 'runs', 's', task, arm, String(rep)),
    setConfig: (next) => root.write('fake/config.json', JSON.stringify(next)),
    go: (args = []) =>
      spawnSync(process.execPath, [path.join(ROOT, 'bin', 'judge.mjs'), 'p', ...args], {
        encoding: 'utf8',
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, CHRONOMETER_ROOT: root.dir, PATH: `${path.join(root.dir, 'fake')}${path.delimiter}${process.env.PATH}`, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' },
      }),
    calls: () => {
      const file = path.join(root.dir, 'fake', 'calls.jsonl');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    },
    judgeOf: (task, arm, rep = 1) => JSON.parse(fs.readFileSync(path.join(api.runDir(task, arm, rep), 'judge.json'), 'utf8')),
    tree: () => {
      const out = {};
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else out[path.relative(path.join(root.dir, 'runs'), full)] = fs.readFileSync(full, 'utf8');
        }
      };
      walk(path.join(root.dir, 'runs'));
      return out;
    },
  };
  return api;
}

const labelOf = (entry, id) => entry.labels[entry.runs.indexOf(id)];

describe('judge: the task, the originals and the files of a call', () => {
  const roots = [];
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const scenario = (options) => {
    const made = judgeScenario(options);
    roots.push(made.dir);
    return made;
  };

  it('puts the scrubbed brief and contract of the task in every call, and names both files in the prompt', () => {
    const r = scenario({ brief: '# T5\n\nA brief that was written for interlock.\n', contract: '# T5\n\n- Alerts are kept newest first.\n' });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    const calls = r.calls();
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.match(call.files['task-brief.md'], /A brief that was written for \[redacted\]\./);
      assert.doesNotMatch(call.files['task-brief.md'], /interlock/i);
      assert.match(call.files['task-contract.md'], /Alerts are kept newest first\./);
      assert.match(call.prompt, /task-brief\.md/);
      assert.match(call.prompt, /task-contract\.md/);
      assert.match(call.prompt, /not on whether the task is complete/);
    }
  });

  it('refuses before any call, a dry run included, a task whose contract is missing or empty, naming the task and the file', () => {
    for (const make of [(r) => fs.rmSync(path.join(r.dir, 'tasks', 'T5', 'contract.md')), (r) => r.write('tasks/T5/contract.md', '  \n')]) {
      const r = scenario();
      make(r);
      for (const args of [['--dry-run'], []]) {
        const run = r.go(args);
        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /^the judge refuses to start, before any call/);
        assert.match(run.stderr, /task T5: contract\.md is (missing|empty)/);
        assert.equal(run.stdout, '');
      }
      assert.equal(r.calls().length, 0);
    }
    const r = scenario();
    fs.rmSync(path.join(r.dir, 'tasks', 'T5', 'brief.md'));
    assert.match(r.go(['--dry-run']).stderr, /task T5: brief\.md is missing/);
  });

  it('holds the original of a changed source file once, none of a file the run adds, and none of the other types', () => {
    const r = scenario({
      snapshotFiles: { 'package-lock.json': '{}\n', 'openspec/specs/menu/spec.md': '# menu\n' },
      diffFor: (task, arm) => diffText(inventoryHunk(`${task}-${arm}`), arm === 'vibe' ? addedHunk('src/stock/sheet.mjs') : [], claudeHunk, lockHunk, specHunk),
    });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    for (const call of r.calls()) {
      const names = Object.keys(call.files).sort();
      assert.deepEqual(names.filter((n) => n.startsWith('original/')), ['original/src/inventory.mjs']);
      assert.equal(call.files['original/src/inventory.mjs'], 'keep40\nold41\nkeep42\n');
      assert.ok(!names.includes('original/src/stock/sheet.mjs'));
      for (const [name, text] of Object.entries(call.files)) assert.ok(!text.includes('ARM-TEXT-CANARY') && !text.includes('LIVING-SPEC-CANARY'), `${name} holds no stripped text`);
      assert.match(call.prompt, /Only source files have one/);
    }
  });

  it('names a source file over 256 KiB and one that is not text as not shown, and writes neither', () => {
    const r = scenario({
      snapshotFiles: { 'src/big.mjs': 'x\n'.repeat(200 * 1024), 'src/blob.mjs': Buffer.from([120, 0, 1, 2, 3]).toString('latin1') },
      diffFor: (task, arm) => diffText(inventoryHunk(`${task}-${arm}`), editHunk('src/big.mjs'), editHunk('src/blob.mjs')),
    });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    for (const call of r.calls()) {
      assert.ok(!('original/src/big.mjs' in call.files) && !('original/src/blob.mjs' in call.files));
      assert.match(call.prompt, /`src\/big\.mjs` \(its size is over 256 KiB\)/);
      assert.match(call.prompt, /`src\/blob\.mjs` \(it is not text\)/);
      assert.ok('original/src/inventory.mjs' in call.files);
    }
  });

  it('writes nothing for a path that holds .. and lists it as not shown', () => {
    const r = scenario({ diffFor: (task, arm) => diffText(inventoryHunk(`${task}-${arm}`), editHunk('src/../outside.mjs')) });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    for (const call of r.calls()) {
      assert.ok(!Object.keys(call.files).some((name) => name.includes('..')));
      assert.match(call.prompt, /outside\.mjs` \(its path leaves the directory\)/);
    }
  });

  it('has a run judged alone read files too: its diff, the task files and the originals, with Read only and no diff text in its prompt', () => {
    const r = scenario({ arms: ['vibe'] });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    const [call] = r.calls();
    assert.deepEqual(Object.keys(call.files).sort(), ['change.diff', 'original/src/inventory.mjs', 'task-brief.md', 'task-contract.md']);
    assert.match(call.files['change.diff'], /^diff --git a\/src\/inventory\.mjs/);
    assert.match(call.args.join(' '), /--tools Read --permission-mode dontAsk --max-turns 64/);
    assert.doesNotMatch(call.prompt, /new41|old41|<untrusted-diff/);
    const stored = r.judgeOf('T5', 'vibe');
    assert.equal(stored.schema, 'chronometer.judge/2');
    assert.equal(stored.absolute.status, 'ok');
    assert.deepEqual(stored.calls.map((c) => c.kind), ['absolute']);
  });

  it('gives a call 60 turns plus one for each file, at most 200', async () => {
    const judge = await load('bin/judge.mjs');
    assert.equal(judge.turnBound(0), 60);
    assert.equal(judge.turnBound(20), 80);
    assert.equal(judge.turnBound(140), 200);
    assert.equal(judge.turnBound(500), 200);
    assert.match(judge.judgeArgs({ model: 'm', withFiles: true, fileCount: 20 }).join(' '), /--tools Read --permission-mode dontAsk --max-turns 80$/);
    assert.match(judge.judgeArgs({ model: 'm' }).join(' '), /--max-turns 1$/);
  });

  it('is unobserved, naming the turn limit, with its cost recorded and no second call, when a group call with 20 files reaches its bound', () => {
    const many = Array.from({ length: 16 }, (_, i) => `src/m${i + 1}.mjs`);
    const r = scenario({
      snapshotFiles: Object.fromEntries(many.map((name) => [name, 'x\n'])),
      diffFor: () => diffText(...many.map(editHunk)),
      config: { turns: 'max' },
    });
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    const calls = r.calls();
    assert.equal(calls.length, 2, 'one call per order, none asked again');
    for (const call of calls) {
      assert.equal(Object.keys(call.files).length, 20);
      assert.match(call.args.join(' '), /--max-turns 80$/);
    }
    const stored = r.judgeOf('T5', 'vibe');
    for (const entry of stored.groups) {
      assert.equal(entry.status, 'unobserved');
      assert.match(entry.reason, /limit of 80 turns/);
      assert.equal(entry.costUsd, 0.25);
    }
    assert.equal(stored.absolute.status, 'unobserved');
  });

  it('gives every call that reads files the time limit of a group call, and a friction call the shorter one', async () => {
    const judge = await load('bin/judge.mjs');
    for (const kind of ['group', 'absolute']) {
      assert.equal(judge.callTimeoutMs(kind, undefined), 45 * 60_000);
      assert.equal(judge.callTimeoutMs(kind, 5), 5 * 60_000);
    }
    assert.equal(judge.callTimeoutMs('friction', undefined), 15 * 60_000);
    assert.equal(judge.callTimeoutMs('friction', 5), 5 * 60_000);
  });

  it('applies the limit to an absolute call: one that outlasts --timeout-minutes is unobserved for its wall-clock limit', () => {
    const r = scenario({ arms: ['vibe'], config: { sleepMs: 4000 } });
    const run = r.go(['--timeout-minutes', '0.005']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(r.judgeOf('T5', 'vibe').absolute.reason, /wall-clock limit/);
  });

  it('writes files in folders and still refuses a name that leaves the working directory', async () => {
    const judge = await load('bin/judge.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrono-judge-folders-'));
    try {
      const fake = path.join(dir, 'claude');
      fs.writeFileSync(fake, `#!/bin/sh\ncat > /dev/null\nfind . -type f | sort > '${dir}/found.txt'\nprintf '{"type":"result","result":"ok","total_cost_usd":0}'\n`, { mode: 0o755 });
      const base = { prompt: 'p', model: 'm', claudePath: fake, parentEnv: { ...process.env, TOKEN_VAR: 't' }, authVar: 'TOKEN_VAR', timeoutMs: 20_000, scratchBase: path.join(dir, 'scratch'), roots: [path.join(dir, 'protected')] };
      const done = await judge.callJudge({ ...base, files: { 'A.diff': 'a', 'original/src/deep/x.mjs': 'x' } });
      assert.equal(done.exitCode, 0, done.stderr);
      assert.deepEqual(fs.readFileSync(path.join(dir, 'found.txt'), 'utf8').trim().split('\n'), ['./A.diff', './original/src/deep/x.mjs']);
      for (const name of ['../x', 'original/../../x', '/etc/x', 'a//b', './x', 'a\\b', '']) {
        const bad = await judge.callJudge({ ...base, files: { [name]: 'no' } });
        assert.match(bad.error, /bare name or a path under the working directory/, name);
      }
      assert.deepEqual(fs.readdirSync(base.scratchBase), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('judge: reasons and unmet lists are stored with their marks', () => {
  const roots = [];
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const scenario = (options) => {
    const made = judgeScenario(options);
    roots.push(made.dir);
    return made;
  };

  it('stores a reason with its order, its place at HEAD and the mark anchored, in the entry of the group beside its scores', () => {
    const r = scenario({ config: { reasonByDimension: { design: { text: 'restock validates, logs and formats in one function', file: 'src/inventory.mjs', line: 7 } } } });
    assert.equal(r.go().status, 0);
    const stored = r.judgeOf('T5', 'vibe');
    assert.equal(stored.groups.length, 2);
    for (const entry of stored.groups) {
      const reason = entry.reasons.design[labelOf(entry, 'T5-vibe-1')];
      assert.deepEqual(reason, {
        order: entry.order, status: 'ok', text: 'restock validates, logs and formats in one function', file: 'src/inventory.mjs', line: 7, cut: false,
        mark: 'anchored', place: { path: 'src/inventory.mjs', line: 41, side: 'head' },
      });
      assert.ok(entry.scores.design);
    }
    assert.deepEqual(r.judgeOf('T5', 'plan-mode').groups, stored.groups, 'the same entries stand in the file of every run of the group');
  });

  it('stores a context line at HEAD and a removed line as a line before the change', () => {
    const r = scenario({ config: { reasonByDimension: { design: { text: 'context', file: 'src/inventory.mjs', line: 5 }, qa: { text: 'removed', file: 'src/inventory.mjs', line: 6 } } } });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    const label = labelOf(entry, 'T5-vibe-1');
    assert.deepEqual(entry.reasons.design[label].place, { path: 'src/inventory.mjs', line: 40, side: 'head' });
    assert.equal(entry.reasons.qa[label].mark, 'anchored');
    assert.deepEqual(entry.reasons.qa[label].place, { path: 'src/inventory.mjs', line: 41, side: 'base' });
  });

  it('marks a reason about something missing no line, and one that points nowhere unanchored', () => {
    const r = scenario({
      config: {
        reasonByDimension: {
          qa: { text: 'no test covers an empty list', file: 'src/inventory.mjs', line: null },
          design: { text: 'past the end', file: 'src/inventory.mjs', line: 99 },
          language: { text: 'a header line', file: 'src/inventory.mjs', line: 2 },
          domain: { text: 'another file', file: 'src/other.mjs', line: 7 },
        },
      },
    });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    const label = labelOf(entry, 'T5-vibe-1');
    assert.equal(entry.reasons.qa[label].mark, 'no line');
    assert.equal(entry.reasons.qa[label].status, 'ok');
    for (const dimension of ['design', 'language', 'domain']) {
      assert.equal(entry.reasons[dimension][label].mark, 'unanchored', dimension);
      assert.equal(entry.reasons[dimension][label].place, undefined, dimension);
    }
  });

  it('keeps every score and stores a missing reason as absent, saying the block held none', () => {
    const r = scenario({ config: { reasonByDimension: { qa: null } } });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    const label = labelOf(entry, 'T5-vibe-1');
    assert.equal(entry.status, 'ok');
    assert.ok(entry.scores.qa[label] >= 0);
    assert.equal(entry.reasons.qa[label].status, 'absent');
    assert.match(entry.reasons.qa[label].reason, /held no reason|held none/);
    assert.equal(entry.reasons.design[label].status, 'ok');
  });

  it('cuts a reason of 400 characters to 240 and marks it cut', () => {
    const r = scenario({ config: { reasonByDimension: { design: { text: 'z'.repeat(400), file: 'src/inventory.mjs', line: 7 } } } });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    const reason = entry.reasons.design[labelOf(entry, 'T5-vibe-1')];
    assert.equal(reason.text, 'z'.repeat(240));
    assert.equal(reason.cut, true);
  });

  it('stores the reasons of a run judged alone in its absolute entry, by dimension, with the order absolute', () => {
    const r = scenario({ arms: ['vibe'], config: { reasonByDimension: { design: { text: 'one function does three things', file: 'src/inventory.mjs', line: 7 }, qa: { text: 'no test', file: null, line: null } } } });
    assert.equal(r.go().status, 0);
    const { absolute } = r.judgeOf('T5', 'vibe');
    assert.equal(absolute.reasons.design.mark, 'anchored');
    assert.deepEqual(absolute.reasons.design.place, { path: 'src/inventory.mjs', line: 41, side: 'head' });
    assert.equal(absolute.reasons.design.order, 'absolute');
    assert.equal(absolute.reasons.qa.mark, 'no line');
    assert.deepEqual(absolute.unmet, []);
  });

  it('marks a claim quoted when its words are in the contract, and unquoted when they are in neither task file', () => {
    const unmet = [{ quote: 'Alerts are kept   newest first', why: 'sorted oldest first' }, { quote: 'Alerts expire after a day', why: 'never expire' }];
    const r = scenario({ contract: '# T5\n\n- Alerts are kept newest first.\n', config: { unmetByLabel: { A: unmet, B: unmet, C: unmet } } });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'plan-mode').groups;
    assert.deepEqual(entry.unmet[labelOf(entry, 'T5-plan-mode-1')], [
      { quote: 'Alerts are kept   newest first', why: 'sorted oldest first', mark: 'quoted' },
      { quote: 'Alerts expire after a day', why: 'never expire', mark: 'unquoted' },
    ]);
  });

  it('stores an empty list for a label the judge listed nothing for, and null when the block held no list', () => {
    const r = scenario({ config: {} });
    assert.equal(r.go().status, 0);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    assert.deepEqual(entry.unmet[labelOf(entry, 'T5-vibe-1')], []);
    const none = scenario({ config: { unmetOmit: true } });
    assert.equal(none.go().status, 0);
    const [again] = none.judgeOf('T5', 'vibe').groups;
    assert.equal(again.unmet[labelOf(again, 'T5-vibe-1')], null);
  });

  it('does not touch the grade of a run whose claims are listed: its row and grades.json are as they were', () => {
    const unmet = [{ quote: 'The contract of T5.', why: 'one' }, { quote: 'another', why: 'two' }, { quote: 'a third', why: 'three' }];
    const r = scenario({ config: { unmetByLabel: { A: unmet, B: unmet } } });
    for (const arm of ['vibe', 'plan-mode']) r.write(`runs/s/T5/${arm}/1/grades.json`, JSON.stringify({ hidden: { passed: 12, total: 12 }, criteria: [{ id: 'hidden', status: 'pass' }] }));
    const before = { ledger: fs.readFileSync(path.join(r.dir, 'results', 'runs.jsonl'), 'utf8'), grades: ['vibe', 'plan-mode'].map((arm) => fs.readFileSync(path.join(r.runDir('T5', arm), 'grades.json'), 'utf8')) };
    assert.equal(r.go().status, 0);
    const after_ = { ledger: fs.readFileSync(path.join(r.dir, 'results', 'runs.jsonl'), 'utf8'), grades: ['vibe', 'plan-mode'].map((arm) => fs.readFileSync(path.join(r.runDir('T5', arm), 'grades.json'), 'utf8')) };
    assert.deepEqual(after_, before);
    const [entry] = r.judgeOf('T5', 'vibe').groups;
    assert.equal(entry.unmet[labelOf(entry, 'T5-vibe-1')].length, 3);
  });
});

describe('judge: the judge file of schema 2', () => {
  const roots = [];
  after(() => {
    for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
  });
  const scenario = (options) => {
    const made = judgeScenario(options);
    roots.push(made.dir);
    return made;
  };
  const schema1 = (id, extra = {}) => JSON.stringify({ schema: 'chronometer.judge/1', runId: id, judgeModel: 'claude-fable-5-1', absolute: { status: 'ok', scores: { language: 5 }, verdict: 'merge' }, groups: [], pairs: [], ...extra }, null, 2) + '\n';

  it('writes schema 2 and keeps a judge file of schema 1 as judge.1.json, unchanged, reusing nothing from it', () => {
    const r = scenario();
    const old = {};
    for (const arm of ['vibe', 'plan-mode']) {
      old[arm] = schema1(`T5-${arm}-1`);
      r.write(`runs/s/T5/${arm}/1/judge.json`, old[arm]);
    }
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /2 calls, 0 reused/);
    for (const arm of ['vibe', 'plan-mode']) {
      assert.equal(fs.readFileSync(path.join(r.runDir('T5', arm), 'judge.1.json'), 'utf8'), old[arm]);
      assert.equal(r.judgeOf('T5', arm).schema, 'chronometer.judge/2');
    }
  });

  it('never overwrites a kept file: with a judge.1.json already there, the later schema 1 file becomes judge.1.2.json, then judge.1.3.json', () => {
    const r = scenario();
    const dir = r.runDir('T5', 'vibe');
    r.write('runs/s/T5/vibe/1/judge.1.json', 'KEPT-ONE\n');
    r.write('runs/s/T5/vibe/1/judge.json', schema1('T5-vibe-1', { note: 'two' }));
    assert.equal(r.go().status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'judge.1.json'), 'utf8'), 'KEPT-ONE\n');
    assert.match(fs.readFileSync(path.join(dir, 'judge.1.2.json'), 'utf8'), /"note": "two"/);
    r.write('runs/s/T5/vibe/1/judge.json', schema1('T5-vibe-1', { note: 'three' }));
    assert.equal(r.go(['--force']).status, 0);
    assert.match(fs.readFileSync(path.join(dir, 'judge.1.3.json'), 'utf8'), /"note": "three"/);
    assert.match(fs.readFileSync(path.join(dir, 'judge.1.2.json'), 'utf8'), /"note": "two"/);
  });

  it('moves nothing in a dry run, and sends nothing', () => {
    const r = scenario();
    for (const arm of ['vibe', 'plan-mode']) r.write(`runs/s/T5/${arm}/1/judge.json`, schema1(`T5-${arm}-1`));
    const before = r.tree();
    const run = r.go(['--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(r.tree(), before);
    assert.equal(r.calls().length, 0);
  });

  it('makes no call and loses nothing when it runs again over a group of four runs whose two orders are answered', () => {
    const r = scenario({
      arms: ['vibe', 'plan-mode', 'openspec', 'interlock'],
      config: { reasonByDimension: { design: { text: 'a reason', file: 'src/inventory.mjs', line: 7 } }, unmetByLabel: { A: [{ quote: 'The contract of T5.', why: 'x' }], C: [{ quote: 'nope', why: 'y' }] } },
    });
    assert.equal(r.go().status, 0);
    assert.equal(r.calls().length, 2);
    const first = r.tree();
    const again = r.go();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /0 calls, 2 reused/);
    assert.equal(r.calls().length, 2, 'no further call');
    assert.deepEqual(r.tree(), first, 'each of the four judge files holds what it held');
    for (const arm of ['vibe', 'plan-mode', 'openspec', 'interlock']) {
      const stored = r.judgeOf('T5', arm);
      assert.equal(stored.groups.length, 2, arm);
      for (const entry of stored.groups) {
        const label = labelOf(entry, `T5-${arm}-1`);
        assert.equal(entry.reasons.design[label].mark, 'anchored', arm);
        assert.ok(Array.isArray(entry.unmet[label]), arm);
      }
    }
  });

  it('reads a reply one brace short, with its reasons and its unmet lists', () => {
    const r = scenario({ config: { slip: 'brace', unmetByLabel: { A: [{ quote: 'The contract of T5.', why: 'x' }] } } });
    assert.equal(r.go().status, 0);
    const { groups, pairs } = r.judgeOf('T5', 'vibe');
    assert.deepEqual(groups.map((g) => g.status), ['ok', 'ok']);
    assert.equal(groups[0].reasons.design.B.mark, 'anchored');
    assert.equal(groups[0].unmet.A.length, 1);
    assert.deepEqual(groups[0].unmet.B, []);
    assert.ok(pairs.every((p) => p.status === 'ok'));
  });

  it('reads a stored reply again before it calls: nothing is paid twice, and the result is that of a reply read at once', () => {
    const r = scenario({ config: { slip: 'brace' } });
    assert.equal(r.go().status, 0);
    const wanted = r.tree();
    // Put back what the earlier parser left: the reply unread, the pairs of that order unobserved.
    for (const arm of ['vibe', 'plan-mode']) {
      const file = r.judgeOf('T5', arm);
      file.groups = file.groups.map(({ order, runs, labels, scores, verdicts, reasons, unmet, inputs, nonce, costUsd }) => {
        const plain = Object.fromEntries(Object.entries(reasons).map(([d, by]) => [d, Object.fromEntries(Object.entries(by).map(([l, { text, file: f, line }]) => [l, { text, file: f, line }]))]));
        const body = JSON.stringify({ nonce, scores, verdicts, reasons: plain, unmet }).replace('}},"unmet":', '},"unmet":');
        return { order, runs, labels, status: 'unobserved', reason: 'no JSON block carries the call nonce', raw: 'done\n```json\n' + body + '\n```', inputs, nonce, costUsd };
      });
      file.absolute = { status: 'unobserved', reason: 'no group call scored this run on every dimension with a verdict' };
      r.write(`runs/s/T5/${arm}/1/judge.json`, JSON.stringify(file));
    }
    const again = r.go();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /0 calls, 2 reused, judge cost \$1\.0000/);
    assert.equal(r.calls().length, 2, 'no further call');
    assert.deepEqual(r.tree(), wanted);
    assert.match(r.go(['--force']).stdout, /2 calls, 0 reused/);
  });

  it('asks once more for a reply that holds no score, keeps the first reply and counts what it cost', () => {
    const r = scenario({ config: { scoreless: 1 } });
    const done = r.go();
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /3 calls, 0 reused, judge cost \$1\.5000/);
    assert.doesNotMatch(done.stdout, /still without every score/);
    const { groups, pairs } = r.judgeOf('T5', 'vibe');
    assert.deepEqual(groups.map((g) => [g.status, g.attempts?.length ?? 0]), [['ok', 1], ['ok', 0]]);
    assert.equal(groups[0].attempts[0].reason, 'no scores for any dimension');
    assert.match(groups[0].attempts[0].raw, /"scores":\{\}/);
    assert.equal('raw' in groups[0], false, 'a complete answer keeps no raw reply');
    assert.ok(pairs.every((p) => p.status === 'ok'));
  });

  it('stops after the second reply without a score, says so, and a later run asks again for that call alone', () => {
    const r = scenario({ config: { scoreless: 2 } });
    const first = r.go();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /3 calls, 0 reused/);
    assert.match(first.stdout, /1 group call still without every score or verdict after 2 attempts/);
    const { groups, pairs } = r.judgeOf('T5', 'vibe');
    assert.match(groups[0].raw, /"scores":\{\}/, 'the reply is kept, so that its shape can be read');
    assert.ok(pairs.every((p) => p.status === 'unobserved' && /no scores for/.test(p.reason)));
    const again = r.go();
    assert.match(again.stdout, /1 calls, 1 reused/);
    assert.ok(r.judgeOf('T5', 'vibe').pairs.every((p) => p.status === 'ok'));
  });

  it('does not reuse a stored reply that has every score and no verdict', () => {
    const r = scenario({ config: { verdictless: 2 } });
    assert.match(r.go().stdout, /1 group call still without every score/);
    assert.match(r.go().stdout, /1 calls, 1 reused/);
    assert.ok(r.judgeOf('T5', 'vibe').groups.every((g) => g.verdicts));
  });

  it('shows the judge nothing of the folder a workflow keeps its own notes in', () => {
    const r = scenario({ diffFor: (task, arm) => diffText(inventoryHunk(`${task}-${arm}`), addedHunk('.claude/metrics/review-findings.mjs'), addedHunk('hub/.claude/testing/profile.mjs')) });
    assert.equal(r.go().status, 0);
    for (const call of r.calls()) {
      const sent = JSON.stringify(call.files);
      assert.match(sent, /src\/inventory\.mjs/);
      assert.doesNotMatch(sent, /\.claude/);
    }
  });

  it('shows the judge nothing under a directory that was withheld from the run, and still shows it for a run that kept it', () => {
    const config = ['diff --git a/openspec/config.yaml b/openspec/config.yaml', 'new file mode 100644', '--- /dev/null', '+++ b/openspec/config.yaml', '@@ -0,0 +1 @@'];
    const plan = ['diff --git a/openspec/changes/x/tasks.md b/openspec/changes/x/tasks.md', 'new file mode 100644', '--- /dev/null', '+++ b/openspec/changes/x/tasks.md', '@@ -0,0 +1 @@'];
    const canary = { vibe: 'WITHHELD-CONFIG-CANARY', 'plan-mode': 'KEPT-CONFIG-CANARY' };
    const r = scenario({ diffFor: (task, arm) => diffText(inventoryHunk(`${task}-${arm}`), [...config, `+${canary[arm]}`], [...plan, '+PLAN-CANARY']) });
    writeLedger(r, r.rows.map((row) => ({ ...row, livingSpecs: { state: row.arm === 'vibe' ? 'withheld' : 'kept', dirs: ['openspec'] } })));
    const run = r.go();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(r.calls().length, 2);
    for (const call of r.calls()) {
      const sent = JSON.stringify(call.files);
      assert.equal(sent.match(/\+new41/g).length, 2, 'the source of both runs is there');
      assert.match(sent, /KEPT-CONFIG-CANARY/, 'the run that kept the specs is judged as before');
      assert.doesNotMatch(sent, /WITHHELD-CONFIG-CANARY|PLAN-CANARY/);
    }
  });

  it('asks again when what a call would be asked has changed, and reuses an answer older than that check with a word about it', () => {
    const r = scenario({});
    assert.equal(r.go().status, 0);
    assert.match(r.go().stdout, /0 calls, 2 reused, judge cost \$1\.0000\n/);
    for (const arm of ['vibe', 'plan-mode']) {
      const file = r.judgeOf('T5', arm);
      file.groups = file.groups.map(({ inputs, ...older }) => older);
      r.write(`runs/s/T5/${arm}/1/judge.json`, JSON.stringify(file));
    }
    r.write('tasks/T5/brief.md', '# T5\n\nAnother brief.\n');
    assert.match(r.go().stdout, /0 calls, 2 reused, .*2 of the reused answers are older than the check of what a call was asked/);
    assert.match(r.go(['--force']).stdout, /2 calls, 0 reused/);
    r.write('tasks/T5/brief.md', '# T5\n\nA third brief.\n');
    assert.match(r.go().stdout, /2 calls, 0 reused/);
  });

  it('asks again when the stored reply was cut short', () => {
    const r = scenario({ config: { slip: 'cut' } });
    assert.equal(r.go().status, 0);
    assert.deepEqual(r.judgeOf('T5', 'vibe').groups.map((g) => g.status), ['unobserved', 'unobserved']);
    r.setConfig({});
    assert.match(r.go().stdout, /2 calls, 0 reused/);
    assert.deepEqual(r.judgeOf('T5', 'vibe').groups.map((g) => g.status), ['ok', 'ok']);
  });

  it('counts 4 groups, 24 pairs and 8 group calls in a dry run of a sixteen-run phase, and sends nothing', () => {
    const r = scenario({ tasks: ['W1', 'W2', 'W3', 'W4'], arms: ['vibe', 'plan-mode', 'openspec', 'interlock'] });
    assert.equal(r.rows.length, 16);
    const run = r.go(['--dry-run']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^dry run: 4 groups, 24 pairs, \{"group":8\} calls, 0 runs set aside, 0 earlier runs superseded; nothing was sent/);
    assert.equal(r.calls().length, 0);
  });
});
