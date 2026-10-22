// Minimal glob matcher: `*` stays within one path segment, `**` crosses segments.
const cache = new Map()

function compile(pattern) {
  let re = ''
  const p = pattern.replace(/\\/g, '/')
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        i++
        if (p[i + 1] === '/') {
          i++
          re += '(?:.*/)?'
        } else {
          re += '.*'
        }
      } else {
        re += '[^/]*'
      }
    } else if (c === '?') {
      re += '[^/]'
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${re}$`)
}

export function matchGlob(pattern, path) {
  let re = cache.get(pattern)
  if (!re) cache.set(pattern, (re = compile(pattern)))
  return re.test(String(path).replace(/\\/g, '/'))
}

export function matchesAny(patterns, path) {
  return patterns.some(p => matchGlob(p, path))
}

export function parseGlobList(text) {
  return String(text)
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
}
