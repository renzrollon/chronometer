// Moved from targets/kettle/snapshot.mjs buildBaselineSnapshot, helpers and verification included
// (task 1.5 of pluggable-eval-targets). Spec: eval-targets "Snapshot by starting commit".
//
//   buildArchiveSnapshot({ repo, commit, strip, outDir }) -> { commit, outDir }
//   snapshotHash(dir) -> sha256 hex over every path and content under dir
//
// A snapshot is a plain file tree: `git archive` of a commit, minus the strip globs, minus the
// directories that emptied, verified against the commit's blob ids, then renamed into place. The
// build happens in a temporary directory beside `outDir`, so a refusal or a failure leaves
// `outDir` exactly as it was. The file helpers below are shared with targets/kettle/snapshot.mjs.

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  rmdirSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { matchesAny } from './globs.mjs'
import { isInside, realish } from './scratch.mjs'
import { GIT_ENV, git, gitBuffer, resolveCommit } from './target-git.mjs'

/** Every file (and symlink) under root as a sorted list of posix paths relative to it. */
export function listFiles(root, rel = '') {
  const out = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...listFiles(root, path))
    else out.push(path)
  }
  return out.sort()
}

/** Remove every empty directory under root, deepest first. The root itself stays. */
export function removeEmptyDirs(root, rel = '') {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = rel ? `${rel}/${entry.name}` : entry.name
    removeEmptyDirs(root, path)
    if (readdirSync(join(root, path)).length === 0) rmdirSync(join(root, path))
  }
}

/** The git blob id of a file's bytes, in the repository's own object format. */
export function blobId(bytes, like) {
  const algorithm = like.length === 64 ? 'sha256' : 'sha1'
  return createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

/** What git would store for this path: file bytes, or the link target for a symlink. */
export function storedBytes(path) {
  return lstatSync(path).isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path)
}

/** SHA-256 over every file's path and content, in path order. The oracle cache keys on it. */
export function snapshotHash(dir) {
  const hash = createHash('sha256')
  for (const path of listFiles(dir)) {
    const content = createHash('sha256').update(storedBytes(join(dir, path))).digest('hex')
    hash.update(`${path}\0${content}\n`)
  }
  return hash.digest('hex')
}

/** A fresh temporary directory beside `outDir`, so the final rename stays on one filesystem. */
export function tempBeside(outDir) {
  const parent = dirname(resolve(outDir))
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, `.${basename(outDir)}.tmp-`))
}

/** Replace `outDir` with `tempDir`; the old tree is moved aside first and restored if the rename fails. */
export function installAtomically(tempDir, outDir) {
  const target = resolve(outDir)
  let aside = null
  if (existsSync(target)) {
    aside = `${tempDir}.old`
    renameSync(target, aside)
  }
  try {
    renameSync(tempDir, target)
  } catch (error) {
    if (aside) renameSync(aside, target)
    throw error
  }
  if (aside) rmSync(aside, { recursive: true, force: true })
}

/**
 * `git archive` of `commit`, minus the `strip` globs, minus emptied directories, verified against
 * the commit's blob ids. Refuses an `outDir` inside the checkout and a commit that does not resolve.
 *
 * @param {{ repo: string, commit: string, strip?: string[], outDir: string }} o
 * @returns {Promise<{ commit: string, outDir: string }>}
 */
export async function buildArchiveSnapshot({ repo, commit: rev, strip = [], outDir }) {
  if (!repo || !existsSync(repo)) throw new Error(`the checkout ${repo} does not exist`)
  const out = realish(outDir)
  const checkout = realish(repo)
  if (isInside(out, checkout)) throw new Error(`refusing to write ${out}: it lies inside the checkout ${checkout}`)

  const commit = resolveCommit(repo, rev)
  if (!commit) throw new Error(`commit ${rev} does not resolve to a commit in the checkout ${repo}`)

  const stripped = path => matchesAny(strip, path)
  const tempDir = tempBeside(outDir)
  try {
    const archive = gitBuffer(repo, ['archive', '--format=tar', commit])
    const untar = spawnSync('tar', ['-x', '-C', tempDir, '-f', '-'], { input: archive, env: GIT_ENV, maxBuffer: 1 << 20 })
    if (untar.error || untar.status !== 0) {
      throw new Error(`tar could not unpack the archive of ${commit} (${untar.error?.message ?? (untar.stderr || '').toString().trim()})`)
    }

    for (const path of listFiles(tempDir)) if (stripped(path)) rmSync(join(tempDir, path), { force: true })
    removeEmptyDirs(tempDir)

    verifyAgainstTree({ repo, commit, dir: tempDir, stripped })
    installAtomically(tempDir, outDir)
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  return { commit, outDir: resolve(outDir) }
}

/**
 * Every kept path equals the commit's blob, and nothing is present that the commit does not hold.
 * Throws naming the first difference.
 */
function verifyAgainstTree({ repo, commit, dir, stripped }) {
  const listing = git(repo, ['ls-tree', '-r', '-z', commit]).split('\0').filter(Boolean)
  const blobs = new Map()
  for (const record of listing) {
    const tab = record.indexOf('\t')
    const [, type, id] = record.slice(0, tab).split(' ')
    if (type === 'blob') blobs.set(record.slice(tab + 1), id)
  }
  const present = new Set(listFiles(dir))
  for (const [path, id] of blobs) {
    if (stripped(path)) {
      if (present.has(path)) throw new Error(`${path} is on the strip list but is still in the snapshot`)
      continue
    }
    if (!present.has(path)) throw new Error(`${path} is in ${commit} but missing from the snapshot`)
    const actual = blobId(storedBytes(join(dir, path)), id)
    if (actual !== id) throw new Error(`${path} differs from ${commit}: snapshot blob ${actual}, tag blob ${id}`)
  }
  for (const path of present) {
    if (!blobs.has(path)) throw new Error(`${path} is in the snapshot but not in ${commit}`)
  }
}
