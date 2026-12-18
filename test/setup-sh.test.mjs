// setup.sh, the POSIX bootstrap, run under /bin/sh with a temporary home and stub curl, uname and
// id first on PATH. The archive is one the test builds; its bin/node records its arguments.
// Spec: guided-setup "Bootstrap works without Node", "Bootstrap never replaces a Node folder",
// "Bootstrap downloads nothing for a dry run", "Downloads are checked before they are unpacked"
// and "Missing system commands are named, not installed". Design: section 3, D3, D12, D19, D24.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'setup.sh')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-setup-sh-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const SOURCE = readFileSync(SCRIPT, 'utf8')
const VERSION = /^NODE_VERSION="(\d+\.\d+\.\d+)"$/m.exec(SOURCE)[1]
const ARCHIVE = `node-v${VERSION}-linux-x64.tar.gz`

const write = (path, text, mode) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  if (mode) chmodSync(path, mode)
}

/** The command a PATH search finds on this machine, outside the stubs. */
const which = name => {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir && existsSync(join(dir, name))) return join(dir, name)
  }
  return null
}

const STUB_CURL = `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in -o) out="$2"; shift ;; -*) ;; *) url="$1" ;; esac
  shift
done
echo "$url" >> "$CURL_LOG"
name=$(basename "$url")
[ -f "$CURL_FIXTURES/$name" ] || exit 22
cp "$CURL_FIXTURES/$name" "$out"
`
const STUB_UNAME = `#!/bin/sh
case "$1" in -s) echo "\${FAKE_UNAME_S:-Linux}" ;; -m) echo "\${FAKE_UNAME_M:-x86_64}" ;; *) echo "\${FAKE_UNAME_S:-Linux}" ;; esac
`
const STUB_ID = `#!/bin/sh
echo "\${FAKE_UID:-1000}"
`
const STUB_SUDO = `#!/bin/sh
echo "$@" >> "$SUDO_LOG"
exit 1
`
/** A node that answers --version and records any other arguments, one per line. */
const nodeScript = version => `#!/bin/sh
if [ "$1" = "--version" ]; then echo v${version}; exit 0; fi
printf '%s\\n' "$@" > "$NODE_RECORD"
`

const TOOLS = ['head', 'tr', 'cut', 'grep', 'mkdir', 'rm', 'mv', 'tar', 'dirname', 'basename', 'cp', 'cat', 'git', 'sha256sum', 'shasum']

/** A fresh world: home, stub directory, tool directory, fixtures and logs. `without` lists tools to leave off PATH. */
function world({ without = [], sum = VERSION, archiveName = ARCHIVE, listed = true, alsoListed = '', extraStubs = {} } = {}) {
  const dir = mkdtempSync(join(TMP, 'w-'))
  const home = join(dir, 'home')
  const stubs = join(dir, 'stubs')
  const tools = join(dir, 'tools')
  const fixtures = join(dir, 'fixtures')
  for (const folder of [home, stubs, tools, fixtures]) mkdirSync(folder)
  write(join(stubs, 'curl'), STUB_CURL, 0o755)
  write(join(stubs, 'uname'), STUB_UNAME, 0o755)
  write(join(stubs, 'id'), STUB_ID, 0o755)
  for (const [name, text] of Object.entries(extraStubs)) write(join(stubs, name), text, 0o755)
  for (const name of TOOLS) {
    if (without.includes(name)) continue
    const found = which(name)
    if (found) symlinkSync(found, join(tools, name))
  }

  // The archive: one top folder holding bin/node, as Node's own archives do.
  const build = join(dir, 'build')
  write(join(build, `node-v${VERSION}-linux-x64`, 'bin', 'node'), nodeScript(VERSION), 0o755)
  const packed = spawnSync('tar', ['-czf', join(fixtures, archiveName), '-C', build, `node-v${VERSION}-linux-x64`])
  assert.equal(packed.status, 0, String(packed.stderr))
  const hash = createHash('sha256').update(readFileSync(join(fixtures, archiveName))).digest('hex')
  const line = sum === VERSION ? hash : sum
  write(join(fixtures, 'SHASUMS256.txt'), `${'0'.repeat(64)}  node-v${VERSION}-darwin-arm64.tar.gz\n${alsoListed}${listed ? `${line}  ${archiveName}\n` : ''}`)

  const logs = { curl: join(dir, 'curl.log'), record: join(dir, 'node.record'), sudo: join(dir, 'sudo.log') }
  const run = (args = [], env = {}) => {
    const result = spawnSync('/bin/sh', [SCRIPT, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${stubs}:${tools}`,
        HOME: home,
        CURL_LOG: logs.curl,
        CURL_FIXTURES: fixtures,
        NODE_RECORD: logs.record,
        SUDO_LOG: logs.sudo,
        ...env
      }
    })
    return { status: result.status, out: result.stdout, err: result.stderr, text: `${result.stdout}${result.stderr}` }
  }
  const read = file => (existsSync(file) ? readFileSync(file, 'utf8') : null)
  const downloads = () => (read(logs.curl) ?? '').split('\n').filter(Boolean)
  const recorded = () => (read(logs.record) ?? '').split('\n').filter(Boolean)
  /** Plants a ~/opt/node whose bin/node reports `version`. */
  const plant = version => write(join(home, 'opt', 'node', 'bin', 'node'), nodeScript(version), 0o755)
  return { dir, home, run, downloads, recorded, plant, logs, read }
}

/** Every file under a folder with its bytes, for before-and-after comparison. */
function snapshotOf(folder) {
  const out = {}
  const walk = path => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name)
      if (entry.isDirectory()) walk(full)
      else out[full] = readFileSync(full, 'utf8')
    }
  }
  walk(folder)
  return out
}

describe('Bootstrap works without Node', () => {
  test('a fresh account: the pinned Node is unpacked under ~/opt/node and starts bin/setup.mjs with every argument', () => {
    const w = world()
    const result = w.run(['three-way-smoke', '--yes', '--source', 'kettle=/x/y'])
    assert.equal(result.status, 0, result.text)
    assert.ok(existsSync(join(w.home, 'opt', 'node', 'bin', 'node')))
    assert.deepEqual(w.recorded(), [join(ROOT, 'bin', 'setup.mjs'), 'three-way-smoke', '--yes', '--source', 'kettle=/x/y'])
    assert.deepEqual(w.downloads(), [`https://nodejs.org/dist/v${VERSION}/${ARCHIVE}`, `https://nodejs.org/dist/v${VERSION}/SHASUMS256.txt`])
    assert.deepEqual(readdirSync(join(w.home, 'opt')), ['node'], 'the downloads and the unpack folder are gone')
  })

  test('the pinned Node is already there: nothing is downloaded and bin/setup.mjs starts', () => {
    const w = world()
    w.plant(VERSION)
    const result = w.run(['plan-mode-smoke'])
    assert.equal(result.status, 0, result.text)
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(w.recorded(), [join(ROOT, 'bin', 'setup.mjs'), 'plan-mode-smoke'])
  })

  test('root is refused: exit 1, says so, and nothing is written', () => {
    const w = world()
    const result = w.run([], { FAKE_UID: '0' })
    assert.equal(result.status, 1)
    assert.match(result.err, /root/)
    assert.deepEqual(readdirSync(w.home), [])
    assert.deepEqual(w.downloads(), [])
  })

  test('an unsupported system is refused by name, and nothing is downloaded', () => {
    const w = world()
    const result = w.run([], { FAKE_UNAME_S: 'SunOS' })
    assert.equal(result.status, 1)
    assert.match(result.err, /SunOS/)
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(readdirSync(w.home), [])
  })

  test('an unsupported machine type is refused by name', () => {
    const w = world()
    const result = w.run([], { FAKE_UNAME_M: 'riscv64' })
    assert.equal(result.status, 1)
    assert.match(result.err, /riscv64/)
    assert.deepEqual(w.downloads(), [])
  })

  test('--help prints the usage and exits 0 without downloading', () => {
    const w = world()
    const result = w.run(['--help'])
    assert.equal(result.status, 0, result.text)
    assert.match(result.out, /--dry-run/)
    assert.match(result.out, /--source/)
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(readdirSync(w.home), [])
  })
})

describe('Bootstrap never replaces a Node folder', () => {
  test('another version is there: exit 1, both versions named, every file as it was', () => {
    const w = world()
    w.plant('20.1.0')
    const before = snapshotOf(join(w.home, 'opt', 'node'))
    const result = w.run(['plan-mode-smoke'])
    assert.equal(result.status, 1)
    assert.match(result.err, /v20\.1\.0/)
    assert.ok(result.err.includes(`v${VERSION}`))
    assert.match(result.err, /mv /)
    assert.deepEqual(snapshotOf(join(w.home, 'opt', 'node')), before)
    assert.deepEqual(readdirSync(join(w.home, 'opt')), ['node'])
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(w.recorded(), [])
  })

  test('a dry run with another version there: exit 1, both versions named, no download printed', () => {
    const w = world()
    w.plant('20.1.0')
    const result = w.run(['--dry-run'])
    assert.equal(result.status, 1)
    assert.match(result.err, /v20\.1\.0/)
    assert.ok(result.err.includes(`v${VERSION}`))
    assert.ok(!result.text.includes('nodejs.org'), result.text)
    assert.deepEqual(w.downloads(), [])
  })

  test('a folder with no runnable node is not replaced either', () => {
    const w = world()
    mkdirSync(join(w.home, 'opt', 'node'), { recursive: true })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(readdirSync(join(w.home, 'opt', 'node')), [])
  })
})

describe('Bootstrap downloads nothing for a dry run', () => {
  test('with the pinned Node in place that Node starts bin/setup.mjs --dry-run, and nothing is downloaded', () => {
    const w = world()
    w.plant(VERSION)
    const result = w.run(['--dry-run'])
    assert.equal(result.status, 0, result.text)
    assert.deepEqual(w.recorded(), [join(ROOT, 'bin', 'setup.mjs'), '--dry-run'])
    assert.deepEqual(w.downloads(), [])
  })

  test('before any Node is installed it prints the archive and where it unpacks, names the Node of your own, exits 1, creates nothing', () => {
    const w = world()
    const result = w.run(['--dry-run'])
    assert.equal(result.status, 1)
    assert.ok(result.out.includes(ARCHIVE), result.out)
    assert.ok(result.out.includes(join(w.home, 'opt', 'node')), result.out)
    assert.ok(result.out.includes('node bin/setup.mjs --dry-run'), result.out)
    assert.deepEqual(readdirSync(w.home), [], 'nothing under the account home')
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(w.recorded(), [])
  })
})

describe('Downloads are checked before they are unpacked', () => {
  test('a checksum that does not match: exit 1, the download is gone, ~/opt/node does not exist', () => {
    const w = world({ sum: 'f'.repeat(64) })
    const result = w.run(['plan-mode-smoke'])
    assert.equal(result.status, 1)
    assert.match(result.err, /SHA-256/)
    assert.equal(existsSync(join(w.home, 'opt', 'node')), false)
    assert.deepEqual(readdirSync(join(w.home, 'opt')), [], 'no download and no unpack folder is left')
    assert.deepEqual(w.recorded(), [])
  })

  test('a list with no line for the archive stops and names it', () => {
    const w = world({ listed: false })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.ok(result.err.includes(ARCHIVE), result.err)
    assert.equal(existsSync(join(w.home, 'opt', 'node')), false)
    assert.deepEqual(readdirSync(join(w.home, 'opt')), [])
  })

  test('the name is compared whole: a line whose name only looks like the archive is not its line', () => {
    const w = world({ alsoListed: `${'f'.repeat(64)}  ${ARCHIVE.replaceAll('.', '-')}\n${'e'.repeat(64)}  old ${ARCHIVE}\n` })
    const result = w.run(['plan-mode-smoke'])
    assert.equal(result.status, 0, result.text)
    assert.ok(existsSync(join(w.home, 'opt', 'node', 'bin', 'node')))
  })

  test('A list with two sums for the file: exit 1, the archive is named, and nothing is unpacked', () => {
    const w = world({ alsoListed: `${'f'.repeat(64)}  ${ARCHIVE}\n` })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.ok(result.err.includes(`${ARCHIVE} two different sums`), result.err)
    assert.deepEqual(readdirSync(join(w.home, 'opt')), [])
    assert.deepEqual(w.recorded(), [])
  })

  test('a download that fails stops and unpacks nothing', () => {
    const w = world({ archiveName: 'some-other-file.tar.gz' })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.equal(existsSync(join(w.home, 'opt', 'node')), false)
  })
})

describe('Missing system commands are named, not installed', () => {
  test('git is missing on Linux: exit 1, git named, the package line printed', () => {
    const w = world({ without: ['git'] })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.match(result.err, /missing[^\n]*\bgit\b/)
    assert.match(result.err, /apt-get[^\n]*\bgit\b/)
    assert.deepEqual(w.downloads(), [])
    assert.deepEqual(readdirSync(w.home), [])
  })

  test('curl, tar and the SHA-256 tool are named when they are missing', () => {
    const w = world({ without: ['sha256sum', 'shasum', 'tar'] })
    const result = w.run([])
    assert.equal(result.status, 1)
    assert.match(result.err, /\btar\b/)
    assert.match(result.err, /sha256sum/)
  })

  test('on macOS the line names the command-line tools', () => {
    const w = world({ without: ['git'] })
    const result = w.run([], { FAKE_UNAME_S: 'Darwin', FAKE_UNAME_M: 'arm64' })
    assert.equal(result.status, 1)
    assert.match(result.err, /xcode-select/)
  })

  test('sudo is never called: a full run with a stub sudo first on PATH leaves its record empty', () => {
    const w = world({ extraStubs: { sudo: STUB_SUDO } })
    const result = w.run(['plan-mode-smoke'])
    assert.equal(result.status, 0, result.text)
    assert.equal(w.read(w.logs.sudo), null)
  })
})

describe('the file itself', () => {
  test('holds the pinned Node on one line, runs under sh, and downloads from a literal host only', () => {
    assert.match(SOURCE, /^NODE_VERSION="22\.20\.0"$/m)
    assert.equal(SOURCE.split('\n')[0], '#!/bin/sh')
    assert.equal(spawnSync('/bin/sh', ['-n', SCRIPT]).status, 0)
    for (const line of SOURCE.split('\n')) {
      if (/^\s*#/.test(line)) continue
      assert.ok(!/\|\s*(sh|bash|tar)\b/.test(line), `a download is piped: ${line}`)
      assert.ok(!/^\s*sudo\b/.test(line), `sudo is called: ${line}`)
    }
    assert.match(SOURCE, /BASE_URL="https:\/\/nodejs\.org\/dist\/v\$NODE_VERSION"/)
    assert.ok(!/\bcurl\b[^\n]*"\$\{?[A-Z_]*(HOST|URL)\b/.test(SOURCE.replace(/BASE_URL/g, '')), 'curl takes a fixed host')
  })
})
