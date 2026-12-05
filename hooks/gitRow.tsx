import type { EngineInterface } from 'claude-code'

import type { GitChange, GitRepo, GitStatus } from '../types'
import { currentRepos, isDirty, repoIsOpen, toggleRepo } from './git'
import {
  CHAR_W,
  CONTENT_W,
  DIM,
  esc,
  FIGURE,
  FONT,
  FONT_PX,
  LABEL,
  LABEL_CELLS,
  LABEL_W,
  SEG_EMPTY_EDGE,
} from './style'

export { registerGit } from './git'

// The GIT rows, above CTX, in the same grid: the label column, then 10 px type drawn as SVG
// (as CTX draws its boxes), then a chevron that opens that repo's lists. One row per repo that
// isn't clean; clean repos are left out, and with every repo clean there is no GIT row at all.
// In a folder of repos each row starts with the repo's folder name:
//   GIT  Star Online  main · 1 change  ▸
//        Unity        skill-overhaul · 2 staged · 3 changes  ▾
//                     STAGED 2
//                     M DawntidePlains.unity  …/Zones/DawntidePlains
//                     …

/** Most rows one list shows before "+N more" (the band scrolls past its own height anyway). */
export const LIST_MAX = 40
/** The longest repo name a row shows before cutting it. */
const NAME_MAX = 16

const ROW_H = 14
const HEAD_H = 14
const BASE = 10 // baseline in a row
const CODE_W = 11 // the status letter's column, px
/** The divider: label column (~36 px) + gap + content column, faded at both ends. */
const LINE_W = 44 + CONTENT_W

/** VS Code's Source Control letter colours. */
export const codeColor = (code: string) =>
  code === 'M' || code === 'T'
    ? '#E2C08D'
    : code === 'A' || code === 'U' || code === 'R' || code === 'C'
      ? '#73C991'
      : code === 'D'
        ? '#C74E39'
        : '#E4676B'

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

const split = (path: string) => {
  const p = path.replace(/\/$/, '')
  const at = p.lastIndexOf('/')
  return at < 0 ? { name: path, dir: '' } : { name: path.slice(at + 1) + (path.endsWith('/') ? '/' : ''), dir: p.slice(0, at) }
}

const cutEnd = (s: string, n: number) => (s.length <= n ? s : n <= 1 ? '…' : `${s.slice(0, n - 1)}…`)
const cutStart = (s: string, n: number) => (s.length <= n ? s : n <= 1 ? '' : `…${s.slice(s.length - n + 1)}`)

/** The non-zero counts, as [figure, words]: "2 staged", "3 changes". */
const countParts = (git: GitStatus): [string, string][] => {
  const out: [string, string][] = []
  if (git.staged.length > 0) out.push([String(git.staged.length), ' staged'])
  if (git.changes.length > 0) out.push([String(git.changes.length), git.changes.length === 1 ? ' change' : ' changes'])
  return out
}

const countText = (git: GitStatus) => countParts(git).map(([n, w]) => n + w).join(' · ')

/** The row's repo name padded to the others', or null where the session holds one repo only. */
type Name = { text: string; width: number } | null

const svgOpen = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ` +
  `font-family="${FONT}" font-size="${FONT_PX}">`

/** The summary line at 10 px: repo name bright, branch (bright alone, grey after a name), figures bright, words grey. */
function headerSvg(git: GitStatus, name: Name = null): { source: string; width: number } {
  const branch = cutEnd(git.branch || 'HEAD', 24)
  const parts: [string, string, boolean][] = []
  if (name !== null) parts.push([cutEnd(name.text, NAME_MAX).padEnd(name.width + 2), FIGURE, true], [branch, LABEL, false])
  else parts.push([branch, FIGURE, false])
  for (const [n, words] of countParts(git)) parts.push([' · ', DIM, false], [n, FIGURE, true], [words, LABEL, false])
  const chars = parts.reduce((n, [t]) => n + t.length, 0)
  const width = Math.ceil(chars * CHAR_W) + 2
  const spans = parts
    .map(([t, color, bold]) => `<tspan fill="${color}"${bold ? ' font-weight="700"' : ''}>${esc(t)}</tspan>`)
    .join('')
  return {
    width,
    source: `${svgOpen(width, HEAD_H)}<text x="0" y="${BASE + 1}" xml:space="preserve">${spans}</text></svg>`,
  }
}

/** Both lists at 10 px, in the content column; empty lists are left out. */
function listSvg(git: GitStatus): { source: string; height: number } {
  const maxChars = Math.floor((CONTENT_W - CODE_W) / CHAR_W)
  const out: string[] = []
  let y = 0

  const section = (title: string, items: GitChange[]) => {
    if (items.length === 0) return
    if (y > 0) y += 3
    out.push(
      `<text x="0" y="${y + BASE}" letter-spacing="0.6" font-weight="700" fill="${LABEL}">${title}` +
        `<tspan fill="${DIM}" font-weight="400" letter-spacing="0"> ${items.length}</tspan></text>`,
    )
    y += ROW_H
    for (const c of items.slice(0, LIST_MAX)) {
      const { name, dir } = split(c.path)
      const n = cutEnd(name, maxChars)
      const room = maxChars - n.length - 2
      const d = dir && room >= 4 ? cutStart(dir, room) : ''
      out.push(
        `<text x="0" y="${y + BASE}" font-weight="700" fill="${codeColor(c.code)}">${esc(c.code)}</text>` +
          `<text x="${CODE_W}" y="${y + BASE}" xml:space="preserve"><tspan fill="${FIGURE}">${esc(n)}</tspan>` +
          (d ? `<tspan fill="${DIM}">  ${esc(d)}</tspan>` : '') +
          `</text>`,
      )
      y += ROW_H
    }
    if (items.length > LIST_MAX) {
      out.push(`<text x="${CODE_W}" y="${y + BASE}" fill="${DIM}">+${items.length - LIST_MAX} more</text>`)
      y += ROW_H
    }
  }

  section('STAGED', git.staged)
  section('CHANGES', git.changes)
  const height = Math.max(ROW_H, y)
  return { height, source: `${svgOpen(CONTENT_W, height)}${out.join('')}</svg>` }
}

const lineSvg = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${LINE_W}" height="1" viewBox="0 0 ${LINE_W} 1">` +
  `<defs><linearGradient id="f" x1="0" x2="1" y1="0" y2="0">` +
  `<stop offset="0" stop-color="${SEG_EMPTY_EDGE}" stop-opacity="0.2"/>` +
  `<stop offset="0.12" stop-color="${SEG_EMPTY_EDGE}"/>` +
  `<stop offset="0.88" stop-color="${SEG_EMPTY_EDGE}"/>` +
  `<stop offset="1" stop-color="${SEG_EMPTY_EDGE}" stop-opacity="0"/>` +
  `</linearGradient></defs><rect width="${LINE_W}" height="1" fill="url(#f)"/></svg>`

/** The hairline between GIT and CTX, with a little air above and below. */
export function gitDivider($: EngineInterface, e: RenderEvent) {
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  if (e.surface !== 'terminal' && 'Svg' in ui) {
    const Svg = ui.Svg
    return (
      <Box paddingY="xs">
        <Svg source={lineSvg()} width={LINE_W} height={1} alt="" />
      </Box>
    )
  }
  return <Text color={SEG_EMPTY_EDGE}>{'─'.repeat(LABEL_CELLS + 1 + 20 + 5)}</Text>
}

/** The press target of a repo's chevron. */
export const toggleKey = (r: GitRepo) => `git-toggle:${r.path || '.'}`

/** The GIT rows for the band: one per repo that isn't clean. Null with every repo clean, outside git, or before the first read. */
export async function gitRows($: EngineInterface, e: RenderEvent) {
  const all = await currentRepos($)
  if (all === null) return null
  const dirty = all.filter(isDirty)
  if (dirty.length === 0) return null
  // Name the repos only where the session holds more than one.
  const named = all.length > 1
  const nameW = named ? Math.max(...dirty.map(r => Math.min(r.name.length, NAME_MAX))) : 0
  const open = await Promise.all(dirty.map(r => repoIsOpen($, r.path)))
  const ui = $.ui.resolve(e)
  const { Box, Text, Button } = ui
  const desktop = e.surface !== 'terminal' && 'Svg' in ui

  const rows = dirty.map((r, i) => {
    const isOpen = open[i] === true
    const chevron = isOpen ? '▾' : '▸'
    const label = i === 0 ? 'GIT' : ''
    const alt = `Git ${named ? `${r.name} ` : ''}${r.branch}: ${countParts(r)
      .map(([n, w]) => n + w)
      .join(', ')}`

    if (desktop && 'Svg' in ui) {
      const Svg = ui.Svg
      const head = headerSvg(r, named ? { text: r.name, width: nameW } : null)
      const list = isOpen ? listSvg(r) : null
      return (
        <Box key={`git-row:${r.path || '.'}`} flexDirection="column" gap={0}>
          <Box flexDirection="row" alignItems="center" gap="md">
            <Box width={LABEL_W} flexShrink={0}>
              <Text size="footnote" weight="bold" color={LABEL}>
                {label}
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Svg source={head.source} width={head.width} height={HEAD_H} alt={alt} />
            </Box>
            <Button key={toggleKey(r)} plain dimColor onPress={() => void toggleRepo($, r.path)}>
              <Text size="footnote" color={LABEL}>
                {chevron}
              </Text>
            </Button>
          </Box>
          {list !== null ? (
            <Box flexDirection="row" gap="md" paddingTop="xs" paddingBottom="xs">
              <Box width={LABEL_W} flexShrink={0} />
              <Box flexShrink={0}>
                <Svg source={list.source} width={CONTENT_W} height={list.height} alt={`Git changes in ${r.name}`} />
              </Box>
            </Box>
          ) : null}
        </Box>
      )
    }

    // Terminal: the same grid in cells.
    const header = (
      <Box flexDirection="row" gap={1}>
        <Text bold color={LABEL}>
          {label.padEnd(LABEL_CELLS)}
        </Text>
        <Button key={toggleKey(r)} plain onPress={() => void toggleRepo($, r.path)}>
          {named ? <Text bold>{cutEnd(r.name, NAME_MAX).padEnd(nameW + 2)}</Text> : null}
          <Text dimColor={named}>{r.branch || 'HEAD'}</Text>
          <Text dimColor>
            {` · ${countText(r)}`} {chevron}
          </Text>
        </Button>
      </Box>
    )
    if (!isOpen) return <Box key={`git-row:${r.path || '.'}`} flexDirection="column" gap={0}>{header}</Box>

    const section = (title: string, items: GitChange[]) =>
      items.length === 0 ? null : (
        <Box flexDirection="column" gap={0} key={title}>
          <Text>
            <Text bold color={LABEL}>
              {title}
            </Text>
            <Text dimColor> {items.length}</Text>
          </Text>
          {items.slice(0, LIST_MAX).map(ch => {
            const { name, dir } = split(ch.path)
            return (
              <Text key={`${title}:${ch.path}`} wrap="truncate-end">
                <Text bold color={codeColor(ch.code)}>
                  {ch.code}
                </Text>
                <Text> {name}</Text>
                {dir ? <Text dimColor>{`  ${dir}`}</Text> : null}
              </Text>
            )
          })}
          {items.length > LIST_MAX ? <Text dimColor>{`+${items.length - LIST_MAX} more`}</Text> : null}
        </Box>
      )

    return (
      <Box key={`git-row:${r.path || '.'}`} flexDirection="column" gap={0}>
        {header}
        <Box flexDirection="column" gap={0} paddingLeft={LABEL_CELLS + 1 + (named ? nameW + 2 : 0)}>
          {section('STAGED', r.staged)}
          {section('CHANGES', r.changes)}
        </Box>
      </Box>
    )
  })

  return (
    <Box flexDirection="column" gap={0}>
      {rows}
    </Box>
  )
}

/** For tests and previews. */
export const svgs = { headerSvg, listSvg, lineSvg }
