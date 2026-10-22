// Copied from interlock v1.7.0 (eff18b6) bin/interlock diffShape
// Copied from interlock v1.7.0 (eff18b6) bin/interlock nameStatus
// Copied from interlock v1.7.0 (eff18b6) bin/interlock gitText
// Copied from interlock v1.7.0 (eff18b6) bin/interlock headShaOf
//
// Git diff reads against a base, copied verbatim apart from `export` (design D21). Added in this
// repository: `parseUnifiedDiff`, the unified-diff hunk parser that the integrity grader (design
// D14: an edited baseline test line is a `-` line) and the scope grader (out-of-scope line
// counts) read. Every diff-based grader passes `meta.json.gradingBase` as `base`; none derives it.

import { execFileSync } from 'node:child_process'

/** Run git in `root`; stdout on success, an Error carrying git's own words on failure. */
function gitText(root, args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024
    })
  } catch (err) {
    const detail = (err.stderr && String(err.stderr).trim()) || err.message
    throw new Error(detail)
  }
}

/** HEAD's sha, or null when the root is not a git checkout — never a guess. */
function headShaOf(root) {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return out.trim() || null
  } catch {
    return null
  }
}


/**
 * The diff shape against a base: `git diff --numstat -z <base>...HEAD`. A
 * binary row (`-\t-\tpath`) counts as one file and no lines; a rename counts
 * as git reports it, and both of its paths are changed paths. A base that is
 * HEAD or a descendant of it diffs empty by construction, so it carries
 * `nothingToDiff` instead of counts — an empty diff there proves nothing about
 * the change. Throws when git cannot diff the base against HEAD.
 */
export function diffShape(root, base, headSha) {
  const explain = err => new Error(`git could not diff ${base} against HEAD: ${err.message}`)
  // HEAD as the repository has it; the caller's sha only when it cannot be read.
  const head = headShaOf(root) || headSha
  let mergeBase
  try {
    mergeBase = gitText(root, ['merge-base', base, 'HEAD']).trim()
  } catch (err) {
    throw explain(err)
  }
  if (head && mergeBase === head) {
    return {
      base,
      paths: [],
      nothingToDiff: `--base ${base} is HEAD or a descendant of it, so ${base}...HEAD is empty by construction and says nothing about the change`
    }
  }
  let out
  try {
    out = gitText(root, ['diff', '--numstat', '-z', `${base}...HEAD`])
  } catch (err) {
    throw explain(err)
  }
  // -z: `added\tdeleted\tpath\0`, or for a rename `added\tdeleted\t\0old\0new\0`.
  let changedLines = 0
  let changedFiles = 0
  let binaryFiles = 0
  const paths = []
  const tokens = out.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i]) continue
    const [added, deleted, path] = tokens[i].split('\t')
    if (path) {
      paths.push(path)
    } else {
      paths.push(...tokens.slice(i + 1, i + 3).filter(Boolean))
      i += 2
    }
    changedFiles += 1
    if (added === '-' || deleted === '-') {
      binaryFiles += 1
      continue
    }
    changedLines += (Number(added) || 0) + (Number(deleted) || 0)
  }
  return { base, changedLines, changedFiles, binaryFiles, paths }
}

/**
 * The paths `<base>...HEAD` adds, edits and deletes, for the spec-coverage
 * facts. Renames are not detected (`--no-renames`), so a rename is a delete of
 * the old path and an add of the new one — which is how the signal reads it. A
 * type change is an edit. Throws when git cannot diff the base against HEAD.
 */
export function nameStatus(root, base) {
  let out
  try {
    out = gitText(root, ['diff', '--name-status', '--no-renames', '-z', `${base}...HEAD`])
  } catch (err) {
    throw new Error(`git could not list the files ${base}...HEAD changes: ${err.message}`)
  }
  const result = { added: [], modified: [], deleted: [] }
  // -z: `status\0path\0`, one pair per file.
  const tokens = out.split('\0')
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const status = tokens[i]
    const path = tokens[i + 1]
    if (!status || !path) continue
    if (status.startsWith('A')) result.added.push(path)
    else if (status.startsWith('D')) result.deleted.push(path)
    else result.modified.push(path)
  }
  return result
}

// --- the unified-diff hunk parser (written here, not copied) -------------------

/** Undo git's C-style quoting of a path ("a/with\ttab"); an unquoted path is returned as is. */
function unquote(token) {
  if (!(token.startsWith('"') && token.endsWith('"') && token.length >= 2)) return token
  const bytes = []
  const body = token.slice(1, -1)
  const simple = { n: 10, t: 9, r: 13, b: 8, f: 12, a: 7, v: 11, '\\': 92, '"': 34 }
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'))
      continue
    }
    const next = body[++i]
    if (next in simple) bytes.push(simple[next])
    else if (/[0-7]/.test(next)) {
      let octal = next
      while (octal.length < 3 && /[0-7]/.test(body[i + 1] || '')) octal += body[++i]
      bytes.push(parseInt(octal, 8))
    } else bytes.push(...Buffer.from(next, 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

/** Strip the `a/` or `b/` prefix git puts on a path; `/dev/null` is no path. */
function sidePath(token) {
  const text = unquote(token.trim())
  if (text === '/dev/null') return null
  return text.replace(/^[ab]\//, '')
}

/** `diff --git a/<old> b/<new>` -> [old, new]; a name holding ` b/` is resolved when both sides agree. */
function splitGitHeader(rest) {
  const quoted = rest.match(/^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/)
  if (quoted && (rest.startsWith('"') || !rest.includes(' b/', rest.indexOf(' b/') + 1))) {
    return [sidePath(quoted[1]), sidePath(quoted[2])]
  }
  if (rest.startsWith('a/')) {
    for (let at = rest.indexOf(' b/'); at !== -1; at = rest.indexOf(' b/', at + 1)) {
      const left = rest.slice(2, at)
      const right = rest.slice(at + 3)
      if (left === right) return [left, right]
    }
    const first = rest.indexOf(' b/')
    if (first !== -1) return [rest.slice(2, first), rest.slice(first + 3)]
  }
  return [null, null]
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * Parse `git diff` / `git format-patch` output into files and hunks.
 *
 * Each file is `{ path, oldPath?, status, hunks }` with status `modified`, `added`, `deleted` or
 * `renamed` (`path` is the new name for a rename, the old name for a delete). Each hunk is
 * `{ oldStart, oldLines, newStart, newLines, added, removed }` where `removed` lines are numbered
 * on the old side and `added` lines on the new side. An omitted count is 1, as in `@@ -20 +19,0 @@`.
 * The hunk's counts decide where it ends, so a removed line whose text starts with `-- ` is never
 * mistaken for a `--- a/file` header, and the `\ No newline at end of file` marker is not a line.
 * A binary or mode-only file has no hunks. Returns `[]` for an empty patch.
 */
export function parseUnifiedDiff(text) {
  const files = []
  if (typeof text !== 'string' || !text) return files
  const lines = text.split('\n')
  let file = null
  let hunk = null
  let oldLeft = 0
  let newLeft = 0
  let oldNo = 0
  let newNo = 0

  const finish = () => {
    if (!file) return
    if (file.status === 'deleted' && file.oldName) file.path = file.oldName
    else if (file.newName) file.path = file.newName
    else if (file.oldName) file.path = file.oldName
    if (file.status === 'renamed') file.oldPath = file.oldName
    delete file.oldName
    delete file.newName
    files.push(file)
  }

  for (const line of lines) {
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const sign = line[0]
      if (sign === '\\') continue
      if (sign === '+') {
        hunk.added.push({ line: newNo++, text: line.slice(1) })
        newLeft--
        continue
      }
      if (sign === '-') {
        hunk.removed.push({ line: oldNo++, text: line.slice(1) })
        oldLeft--
        continue
      }
      if (sign === ' ' || line === '') {
        oldNo++
        newNo++
        oldLeft--
        newLeft--
        continue
      }
      // Anything else ends a hunk that ran short; fall through to header handling.
      oldLeft = 0
      newLeft = 0
    }
    if (line.startsWith('\\')) continue

    if (line.startsWith('diff --git ')) {
      finish()
      const [oldName, newName] = splitGitHeader(line.slice('diff --git '.length))
      file = { path: newName || oldName, status: 'modified', hunks: [], oldName, newName }
      hunk = null
      continue
    }
    if (!file) continue
    if (line.startsWith('new file mode')) file.status = 'added'
    else if (line.startsWith('deleted file mode')) file.status = 'deleted'
    else if (line.startsWith('rename from ')) {
      file.status = 'renamed'
      file.oldName = unquote(line.slice('rename from '.length))
    } else if (line.startsWith('rename to ')) {
      file.newName = unquote(line.slice('rename to '.length))
    } else if (line.startsWith('--- ') && !hunk) {
      const side = sidePath(line.slice(4))
      if (side) file.oldName = side
      else if (file.status === 'modified') file.status = 'added'
    } else if (line.startsWith('+++ ') && !hunk) {
      const side = sidePath(line.slice(4))
      if (side) file.newName = side
      else if (file.status === 'modified') file.status = 'deleted'
    } else {
      const match = line.match(HUNK)
      if (match) {
        hunk = {
          oldStart: Number(match[1]),
          oldLines: match[2] === undefined ? 1 : Number(match[2]),
          newStart: Number(match[3]),
          newLines: match[4] === undefined ? 1 : Number(match[4]),
          added: [],
          removed: []
        }
        file.hunks.push(hunk)
        oldLeft = hunk.oldLines
        newLeft = hunk.newLines
        oldNo = hunk.oldStart
        newNo = hunk.newStart
      }
    }
  }
  finish()
  return files
}
