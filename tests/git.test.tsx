import { expect, test } from 'claude-code/testing'

import { parseStatus } from '../hooks/git'
import { svgs } from '../hooks/gitRow'

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

const stubs = (on: TestOn) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: [] } }))
  on('clock.every', () => ({ value: undefined as never }))
}

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const dir = (name: string) => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })

/** A session folder with no sub-repos. */
const noSubRepos = (on: TestOn) => {
  on('fs.list', () => ({ value: [] }))
  on('fs.exists', () => ({ value: false }))
}

const start = ($: any, cwd = '/work/Project') => $.session.start({ cwd, surface: 'desktop', isInteractive: true })

const BAND = (surface: 'desktop' | 'terminal') =>
  ({
    plugin: 'prompt-hud',
    component: 'AbovePrompt',
    surface,
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 30,
      bodyColumns: 120,
      scroll: { offset: 0, bodyRows: 30 },
      view: {},
    },
  }) as const

const STATUS = [
  '## main...origin/main [ahead 1]',
  'M  Assets/_Game/Planets/Juno/Zones/DawntidePlains/DawntidePlains.unity',
  'A  Assets/_Game/Shared/Shaders/GroundTop.hlsl',
  ' M README.md',
  'MM Tools/unity.ps1',
  'R  new/name.cs',
  'old/name.cs',
  '?? Staging/',
  '',
].join('\0')

const svgAlt = async (ui: any, re: RegExp) =>
  (await ui.findAll({ type: 'Svg' })).some((el: any) => re.test(String(el.props?.alt ?? '')))

test('porcelain -z parses into staged and working-tree lists like Source Control', () => {
  const s = parseStatus(STATUS)
  expect(s.branch).toBe('main')
  expect(s.staged.map(c => `${c.code} ${c.path}`)).toEqual([
    'M Assets/_Game/Planets/Juno/Zones/DawntidePlains/DawntidePlains.unity',
    'A Assets/_Game/Shared/Shaders/GroundTop.hlsl',
    'M Tools/unity.ps1',
    'R new/name.cs',
  ])
  expect(s.changes.map(c => `${c.code} ${c.path}`)).toEqual(['M README.md', 'M Tools/unity.ps1', 'U Staging/'])
})

test('GIT row starts closed, a press opens the lists and closes them again', async ($, on) => {
  let out = STATUS
  on('process.run', () => ran(0, out))
  noSubRepos(on)
  stubs(on)
  await start($)

  // Desktop: GIT label in CTX's column, the rest 10 px SVG; one repo, so no repo name.
  let ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /^GIT$/ })).toBeDefined()
  expect(await svgAlt(ui, /^Git main: 4 staged, 3 changes$/)).toBe(true)
  expect(await svgAlt(ui, /Git changes/)).toBe(false)
  await ui.press({ key: 'git-toggle:.' })
  expect(await svgAlt(ui, /Git changes/)).toBe(true)
  await ui.press({ key: 'git-toggle:.' })
  expect(await svgAlt(ui, /Git changes/)).toBe(false)
  await ui.unmount()

  // Terminal: the same in cells.
  ui = await $.ui.mount(BAND('terminal'))
  expect(await ui.find({ type: 'Text', text: /^GIT\s*$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /4 staged/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^STAGED$/ })).toBeUndefined()
  await ui.press({ key: 'git-toggle:.' })
  expect(await ui.find({ type: 'Text', text: /^STAGED$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /DawntidePlains\.unity/ })).toBeDefined()
  await ui.press({ key: 'git-toggle:.' })
  expect(await ui.find({ type: 'Text', text: /^STAGED$/ })).toBeUndefined()
  await ui.unmount()

  // Only changes, nothing staged: the zero is left out.
  out = '## main\0 M README.md\0'
  await start($)
  ui = await $.ui.mount(BAND('desktop'))
  expect(await svgAlt(ui, /^Git main: 1 change$/)).toBe(true)
  await ui.unmount()

  // A clean tree after a commit: no GIT row at all.
  out = '## main\0'
  await start($)
  ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /GIT/ })).toBeUndefined()
  expect(await ui.find({ key: 'git-toggle:.' })).toBeUndefined()
  await ui.unmount()
})

test('a folder of repos: one named row per repo that is not clean, each opening on its own', async ($, on) => {
  // The session's own repo is clean; Unity and Wiki have changes, Sound Workshop is clean,
  // Notes holds no .git, .claude is hidden.
  const byDir: Record<string, string> = {
    '': '## main\0',
    Unity: '## skill-overhaul\0M  Assets/A.cs\0 M Assets/B.cs\0?? Staging/\0',
    Wiki: '## main\0 M src/content/docs/skills.md\0',
    'Sound Workshop': '## main\0',
  }
  // The engine hands the hooks absolute paths: match on the last parts.
  const tail = (p: string | undefined, n: number) => (p ?? '').split(/[\\/]/).slice(-n).join('/')
  on('process.run', (_, e) => ran(0, byDir[tail(e.init?.cwd, 1)] ?? ''))
  on('fs.list', () => ({ value: [dir('Wiki'), dir('Unity'), dir('Sound Workshop'), dir('Notes'), dir('.claude')] }))
  on('fs.exists', (_, e) => ({ value: ['Unity/.git', 'Wiki/.git', 'Sound Workshop/.git'].includes(tail(e.path, 2)) }))
  stubs(on)
  await start($, '/work/Star Online')

  let ui = await $.ui.mount(BAND('desktop'))
  expect(await svgAlt(ui, /^Git Unity skill-overhaul: 1 staged, 2 changes$/)).toBe(true)
  expect(await svgAlt(ui, /^Git Wiki main: 1 change$/)).toBe(true)
  expect(await svgAlt(ui, /Star Online/)).toBe(false)
  expect(await svgAlt(ui, /Sound Workshop/)).toBe(false)
  // "GIT" labels the first row only.
  expect((await ui.findAll({ type: 'Text', text: /^GIT$/ })).length).toBe(1)

  await ui.press({ key: 'git-toggle:Wiki' })
  expect(await svgAlt(ui, /^Git changes in Wiki$/)).toBe(true)
  expect(await svgAlt(ui, /^Git changes in Unity$/)).toBe(false)
  await ui.unmount()

  // Terminal: the names in cells.
  ui = await $.ui.mount(BAND('terminal'))
  expect(await ui.find({ type: 'Text', text: /^Unity\s+$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^skill-overhaul$/ })).toBeDefined()
  await ui.unmount()

  // Everything committed: the GIT rows go.
  for (const k of Object.keys(byDir)) byDir[k] = '## main\0'
  await start($, '/work/Star Online')
  ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /GIT/ })).toBeUndefined()
  await ui.unmount()
})

test('outside a git repo there is no GIT row', async ($, on) => {
  on('process.run', () => ran(128, ''))
  noSubRepos(on)
  stubs(on)
  await start($)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /GIT/ })).toBeUndefined()
  await ui.unmount()
})

test('the list SVG truncates long paths from the start and skips empty lists', () => {
  const { listSvg } = svgs
  const out = listSvg(parseStatus(STATUS)).source
  expect(out).toContain('STAGED')
  expect(out).toContain('DawntidePlains.unity')
  expect(out).toContain('…')
  const clean = listSvg({ branch: 'main', staged: [{ path: 'a.cs', code: 'M' }], changes: [] }).source
  expect(clean).not.toContain('CHANGES')
})

test('the header pads repo names to the longest so branches line up', () => {
  const { headerSvg } = svgs
  const git = parseStatus('## main\0 M a.cs\0')
  expect(headerSvg(git, { text: 'Wiki', width: 5 }).source).toContain('>Wiki   </tspan>')
  expect(headerSvg(git).source).not.toContain('staged')
})
