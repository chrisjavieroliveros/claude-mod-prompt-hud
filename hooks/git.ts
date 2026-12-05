import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, Timer } from 'claude-code'

import type { GitChange, GitRepo, GitStatus } from '../types'

// Follows `git status` of the session's folder and of every repo one level below it (a folder
// of repos, like Star Online, each with its own .git), for the GIT rows: polled every 3 s, and
// again right after each tool call, so the lists match the editor's Source Control view. The
// sub-repos are looked for again every 30 s and after each tool call. Only a change in the
// result is stored, so idle repos never redraw the band.

const repos = atom({ plugin: 'prompt-hud', key: 'repos' } as const, null)
const openRepos = atom({ plugin: 'prompt-hud', key: 'reposOpen' } as const, [])

export const POLL_MS = 3000
/** Look for new or removed sub-repos every this many polls (30 s). */
const DISCOVER_EVERY = 10
/** Folders never looked into for a sub-repo. */
const SKIP = new Set(['node_modules', 'Library', 'Temp', 'Logs', 'obj', 'bin'])

/** `git status --porcelain=v1 -b -z` -> branch, staged and working-tree changes. */
export function parseStatus(out: string): GitStatus {
  const parts = out.split('\0')
  let branch = ''
  const staged: GitChange[] = []
  const changes: GitChange[] = []

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] ?? ''
    if (p.length < 3) continue
    if (p.startsWith('## ')) {
      // "## main...origin/main [ahead 1]", "## No commits yet on main", "## HEAD (no branch)"
      branch = p
        .slice(3)
        .replace(/^No commits yet on /, '')
        .split('...')[0]!
        .split(' ')[0]!
      continue
    }
    const x = p[0]!
    const y = p[1]!
    const path = p.slice(3)
    // A rename or copy carries its old path as the next entry.
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') i++

    if (x === '?' && y === '?') {
      changes.push({ path, code: 'U' })
      continue
    }
    if (x === '!' && y === '!') continue
    if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) {
      changes.push({ path, code: '!' }) // merge conflict
      continue
    }
    if (x !== ' ') staged.push({ path, code: x })
    if (y !== ' ') changes.push({ path, code: y })
  }

  return { branch, staged, changes }
}

export const isDirty = (r: GitStatus) => r.staged.length + r.changes.length > 0

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Every repo found (clean ones too), the session's own first; null before the first read or with none. */
export async function currentRepos($: EngineInterface): Promise<GitRepo[] | null> {
  const v = await read($, repos)
  return Array.isArray(v) ? v : null
}

export async function repoIsOpen($: EngineInterface, path: string): Promise<boolean> {
  const v = await read($, openRepos)
  return Array.isArray(v) && v.includes(path)
}

export async function toggleRepo($: EngineInterface, path: string): Promise<void> {
  await update($, openRepos, open => {
    const list = Array.isArray(open) ? open : []
    return list.includes(path) ? list.filter(p => p !== path) : [...list, path]
  })
}

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p

let cwd = ''
let subRepos: string[] = []
let polls = 0
let running = false

/** The folders one level below the session's that hold their own `.git` (a folder or a file). */
export async function findSubRepos($: EngineInterface): Promise<string[]> {
  try {
    const entries = await $.fs.list()
    const dirs = entries.filter(d => d.kind === 'dir' && !d.name.startsWith('.') && !SKIP.has(d.name))
    const found = await Promise.all(
      dirs.map(async d => ((await $.fs.exists(`${d.name}/.git`).catch(() => false)) ? d.name : null)),
    )
    return found.filter((n): n is string => n !== null).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

async function statusOf($: EngineInterface, dir: string): Promise<GitStatus | null> {
  try {
    const r = await $.process.run(
      ['git', '--no-optional-locks', 'status', '--porcelain=v1', '-b', '-z'],
      dir === '' ? { timeoutMs: 15_000 } : { cwd: dir, timeoutMs: 15_000 },
    )
    return r.exitCode === 0 ? parseStatus(r.stdout) : null
  } catch {
    return null
  }
}

/** Reads every repo's `git status` once; stores the list only when it changed. No repo at all: null. */
export async function refreshGit($: EngineInterface, rediscover = false): Promise<void> {
  if (running) return
  running = true
  try {
    if (rediscover || polls % DISCOVER_EVERY === 0) subRepos = await findSubRepos($)
    polls++
    const dirs = ['', ...subRepos]
    const found = await Promise.all(dirs.map(d => statusOf($, d)))
    const list: GitRepo[] = []
    found.forEach((s, i) => {
      if (s === null) return
      const path = dirs[i]!
      list.push({ ...s, path, name: path === '' ? baseName(cwd) || '.' : path })
    })
    const next = list.length === 0 ? null : list
    const prev = await currentRepos($)
    if (!same(prev, next)) await update($, repos, () => next)
  } finally {
    running = false
  }
}

export function registerGit(on: On): void {
  let timer: Timer | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    cwd = e.cwd ?? ''
    polls = 0
    timer?.cancel()
    await refreshGit($, true)
    timer = $.clock.every(POLL_MS, () => void refreshGit($))
    return result
  })

  // A tool call (an edit, a commit, a git add, a clone) usually changes it: look straight away.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    void refreshGit($, true)
    return result
  })
}
