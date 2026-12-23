import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Cmd, Open, Panel, Stats, View } from '../types'
import { LOGOS } from './logos'

const PANE = 'skill-finder'
const TITLE = 'Skill Finder'
const COMMAND = 'skill-finder-panel'
// Remembered across sessions: once hidden, it stays hidden until unhidden.
const HIDDEN_KEY = 'panelHidden'

// The shape tag declines what an older version stored, which outlives a reload.
const panel = atom({ plugin: 'skill-finder-band', key: 'panel' } as const, { stats: null, error: '', isScanning: false } as Panel, {
  shape: 'panel-5',
})
const open = atom({ plugin: 'skill-finder-band', key: 'open' } as const, { commands: false, plugins: false, services: false } as Open)
const commands = atom({ plugin: 'skill-finder-band', key: 'commands' } as const, [] as Cmd[])
const typed = atom({ plugin: 'skill-finder-band', key: 'typed' } as const, '')
// Rows opened to their full text, lists showing every row, and plugin switches waiting for a reload.
const view = atom({ plugin: 'skill-finder-band', key: 'view' } as const, { expanded: [], showAll: [], switching: {} } as View)
// A newer version saved on disk than the one running now; '' while they match.
const newer = atom({ plugin: 'skill-finder-band', key: 'newer' } as const, '')
let stopWatch: unknown
let running: string | undefined // module variables start over at each reload, so this is the loaded version

async function checkVersion($: EngineInterface): Promise<void> {
  let version = ''
  try {
    version = String(JSON.parse((await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as string).version ?? '')
  } catch {
    return // missing or half-saved file: check again next time
  }
  if (!version) return
  running ??= version
  await update($, newer, () => (version === running ? '' : version))
}

// Live from the engine: what this session actually loaded, with connection status. Config files can't tell that.
const SERVERS = { plugin: 'engine', key: 'servers' } as const
const PLUGINS = { plugin: 'engine', key: 'plugins' } as const

// Runs the installed skill's script; -c with expanduser because the mod has no way to name the home folder.
const CODE =
  'import runpy,os,sys; sys.argv=["sf","stats"]; ' +
  'runpy.run_path(os.path.expanduser("~/.claude/skills/skill-finder/scripts/sf.py"), run_name="__main__")'

async function loadCommands($: EngineInterface): Promise<void> {
  const list = await $.command.list().catch(() => [])
  await update($, commands, () => list.map(c => ({ name: c.name, description: c.description, source: c.source, plugin: c.plugin })))
}

async function refresh($: EngineInterface): Promise<void> {
  await update($, panel, p => ({ ...p, isScanning: true }))
  void checkVersion($)
  void loadCommands($)
  const cwd = await $.session.cwd()
  for (const py of ['python', 'python3', 'py']) {
    const r = await $.process.run([py, '-c', CODE], { cwd, timeoutMs: 20000 }).catch(() => undefined)
    if (r === undefined || r.exitCode !== 0) continue
    try {
      const stats = JSON.parse(r.stdout) as Stats
      await update($, panel, p => ({ ...p, stats, error: '', isScanning: false }))
      return
    } catch {
      // not JSON: try the next interpreter
    }
  }
  await update($, panel, p => ({
    ...p,
    isScanning: false,
    error: "Couldn't scan your skills. Skill Finder needs Python installed and the skill-finder skill in ~/.claude/skills.",
  }))
}

const show = async ($: EngineInterface) => {
  await $.store.set(HIDDEN_KEY, false)
  return $.ui.open({ id: PANE, title: TITLE })
}

const hide = async ($: EngineInterface) => {
  await $.store.set(HIDDEN_KEY, true)
  await $.ui.close({ id: PANE })
}

const isOpen = async ($: EngineInterface) => (await $.ui.panes()).some(p => p.id === PANE)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const pct = (part: number, whole: number) => `${Math.max(1, Math.round((part / Math.max(whole, 1)) * 100))}%`
// "/anthropic-skills:docs ~ /anthropic-skills:pdf" reads as "docs ↔ pdf".
const bare = (cmd: string) => cmd.replace(/^\/[\w-]+:/, '/').replace(/^\//, '')
const ago = (days: number | null) => (days === null ? '' : days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`)

// Plain words for where something came from and how it's doing.
export const WHERE: Record<string, string> = {
  user: 'Added by you',
  project: 'This project',
  local: 'This project (just you)',
  plugin: 'From a plugin',
  synced: 'From your Claude account',
  claudeai: 'From your Claude account',
  builtin: 'Built into Claude Code',
  managed: 'Set by your organization',
  session: 'This session only',
}

type Tone = 'success' | 'warning' | 'error' | undefined
export const SERVER_STATE: Record<string, [string, Tone, string]> = {
  connected: ['Connected', 'success', ''],
  'needs-auth': ['Needs sign-in', 'warning', 'type /mcp and pick it'],
  failed: ['Not working', 'error', 'check it in /mcp'],
  pending: ['Connecting…', undefined, ''],
  disabled: ['Turned off', undefined, 'turn it on in /mcp'],
}
const PLUGIN_STATE: Record<string, [string, Tone]> = {
  enabled: ['On', 'success'],
  disabled: ['Off', undefined],
  failed: ['Has an error', 'error'],
}

// Services Claude Code runs for itself (this editor, artifacts, mod tools): not something a person set up.
const INTERNAL_SCOPES = new Set(['sdk', 'dynamic'])
const title = (s: string) => s.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

/** "plugin:engineering:slack" → Slack, from the engineering plugin; "claude.ai Google Drive" → Google Drive, your Claude account. */
export function serviceName(name: string, scope: string): { label: string; from: string; isInternal: boolean } {
  const m = /^plugin:([^:]+):(.+)$/.exec(name)
  if (m) return { label: title(m[2] ?? name), from: `${m[1]} plugin`, isInternal: false }
  if (name.startsWith('claude.ai ')) return { label: name.slice(10), from: 'your Claude account', isInternal: false }
  return { label: name, from: WHERE[scope] ?? scope, isInternal: INTERNAL_SCOPES.has(scope) || name === 'plugin-authoring' }
}

// Everyday words people type, and the words command descriptions use for the same thing.
const SYNONYMS: Record<string, string[]> = {
  test: ['test', 'spec', 'qa', 'coverage'],
  deploy: ['deploy', 'release', 'ship', 'publish'],
  doc: ['doc', 'docs', 'documentation', 'readme', 'document'],
  clean: ['clean', 'cleanup', 'refactor', 'simplify', 'tidy', 'debt'],
  bug: ['bug', 'debug', 'fix', 'error', 'broken', 'crash'],
  fix: ['fix', 'debug', 'bug', 'error'],
  review: ['review', 'audit', 'check'],
  design: ['design', 'ui', 'ux', 'style', 'polish', 'layout'],
  slow: ['slow', 'performance', 'speed', 'jank', 'fast'],
  memory: ['memory', 'remember', 'context'],
  cost: ['cost', 'usage', 'tokens', 'spend'],
  start: ['init', 'start', 'setup', 'new'],
  setup: ['setup', 'config', 'settings', 'install', 'init'],
  security: ['security', 'secure', 'vulnerability', 'safe'],
  animate: ['animate', 'animation', 'motion', 'transition'],
  plan: ['plan', 'design', 'architecture', 'system'],
}
const STOP = new Set('a an and are as at be by can do does for from get help how i in is it me my of on or our please some that the this to up use want we what with you your'.split(' '))

const wordRe = (w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es|ed|ing|er|ers|ment)?\\b`, 'i')

/** The commands most likely to help with what the person typed, best first. No model call: instant. */
export function suggest(text: string, list: Cmd[], max = 3): Cmd[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9-]+/g)?.filter(w => w.length >= 3 && !STOP.has(w)) ?? []
  if (words.length === 0) return []
  const scored = list.map(c => {
    let score = 0
    for (const w of words) {
      const alts = SYNONYMS[w] ?? Object.entries(SYNONYMS).find(([k]) => w.startsWith(k))?.[1] ?? [w]
      if (alts.some(a => wordRe(a).test(c.name.replace(/[-:_]/g, ' ')))) score += 3
      else if (alts.some(a => wordRe(a).test(c.description))) score += 1
    }
    return { c, score }
  })
  return scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).map(x => x.c)
}

// What a description says first; the trigger lists after it are for Claude, not for people.
const firstSentence = (d: string) => d.split(/(?<=[.!?])\s/)[0] ?? d
const CAP = 5 // rows a group shows before "Show all"

// Apps without a shipped logo get a steady color from their name.
/** The app's real logo, white on its brand color in a rounded square, or undefined when we don't ship one. */
export function logoSvg(label: string): string | undefined {
  const logo = LOGOS[label.toLowerCase()]
  if (!logo) return undefined
  const [color, d] = logo
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="${color}"/><path transform="translate(5 5) scale(0.5833)" fill="#fff" d="${d}"/></svg>`
}
const PALETTE = ['#2f6fdf', '#1f9d74', '#b4572e', '#7a52c7', '#c23d6b', '#2b8a9e']
export const appColor = (label: string) =>
  LOGOS[label.toLowerCase()]?.[0] ?? PALETTE[[...label].reduce((n, ch) => n + ch.charCodeAt(0), 0) % PALETTE.length]!

export type Rec = { name: string; does: string; why: string; isInstalled: boolean }
/** Installed picks the script found (dropping ones this session can't run), then plugins worth adding. */
export function recommend(s: Stats, cmds: Cmd[]): Rec[] {
  const byName = new Map(cmds.map(c => [c.name, c]))
  const mine = s.fits.flatMap(([cmd, does, why]) => {
    const c = byName.get(cmd.slice(1))
    // The engine's description is whole; the script's is its first two sentences.
    return c || does ? [{ name: cmd.slice(1), does: c?.description || does, why, isInstalled: true }] : []
  })
  return [...mine, ...s.suggest.map(([name, does, why]) => ({ name, does, why, isInstalled: false }))]
}

export const SOURCE: Record<string, string> = {
  user: 'Your own',
  plugin: 'From plugins',
  builtin: 'Built into Claude Code',
  mcp: 'From connected services',
}

/** How full the room in every chat is: skill notes are read before you type anything. */
export function load(tokens: number): { label: string; tone: 'success' | 'warning' | 'error'; percent: number } {
  const percent = Math.min(100, Math.round((tokens / 15000) * 100))
  if (tokens < 6000) return { label: 'Light', tone: 'success', percent }
  if (tokens < 15000) return { label: 'Medium', tone: 'warning', percent }
  return { label: 'Heavy', tone: 'error', percent }
}

type Health = { label: string; tone: 'success' | 'warning' | 'error'; issues: string[] }

export function health(s: Stats): Health {
  const issues: string[] = []
  if (s.neverUsedCount > 0) {
    issues.push(
      `${plural(s.neverUsedCount, 'skill')} you've never used take up ${pct(s.neverUsedTokens, s.tokens)} of that room, like ${s.neverUsed.slice(0, 3).map(bare).join(', ')}`,
    )
  }
  if (s.offTopicCount > 0) {
    issues.push(
      `${plural(s.offTopicCount, 'skill')} ${s.offTopicCount === 1 ? "isn't" : "aren't"} for this kind of project: ${s.offTopic.slice(0, 3).map(bare).join(', ')}`,
    )
  }
  if (s.overlaps > 0) {
    const eg = s.overlapPairs[0]?.split(' ~ ').map(bare).join(' ↔ ')
    issues.push(`${plural(s.overlaps, 'pair')} do similar jobs${eg ? `, like ${eg}` : ''}`)
  }
  const level = load(s.tokens)
  if (level.label === 'Heavy') return { label: 'Heavy', tone: 'error', issues }
  if (issues.length === 0) return { label: 'Looks good', tone: 'success', issues }
  return { label: 'Could be trimmed', tone: 'warning', issues }
}


// What each button asks Claude, as if the person typed it: a press is consent for one turn.
export const ASK = {
  report: 'Use /skill-finder to give me the full report for this project.',
  cleanup: 'Use /skill-finder to show me how to clean up my skills setup, in plain words.',
  brief: 'Use /skill-finder brief to write the project brief (PROJECT_BRIEF.md) for this project.',
  find: (task: string) => `Use /skill-finder to find the best skill for this: ${task}`,
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // Runs again on every /reload-plugins: from here the engine's own on/off is the truth, so no switch stays "waiting".
    await update($, view, x => ({ ...x, switching: {} }))
    await checkVersion($)
    stopWatch ??= $.clock.every(30000, () => void checkVersion($))
    await $.command.register({
      name: COMMAND,
      description: 'Show or hide the Skill Finder side panel (on | off; no argument toggles)',
      argumentHint: '[on | off]',
    })
    const hidden = await $.store.get(HIDDEN_KEY).catch(() => undefined)
    if (hidden !== true) void $.ui.open({ id: PANE, title: TITLE })
    void refresh($)
    return result
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    const wantOpen = arg === 'on' ? true : arg === 'off' ? false : !(await isOpen($))
    if (wantOpen) {
      await show($)
      void refresh($)
      return { text: 'Skill Finder panel shown. Hide it with the ✕ at its top or /skill-finder-panel off.' }
    }
    await hide($)
    return { text: 'Skill Finder panel hidden. Bring it back with /skill-finder-panel.' }
  })

  // Closing the pane by its own close mark counts as hiding it, so it stays closed next session too.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await $.store.set(HIDDEN_KEY, true)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Input } = els
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined // the terminal draws no Svg: it keeps the letter tile
    const p = await read($, panel)
    const folds = await read($, open)
    const cmds = await read($, commands)
    const text = await read($, typed)
    const pending = await read($, newer)
    const v = await read($, view)
    const servers = (await $.state.get(SERVERS).catch(() => undefined))?.value
    const plugins = (await $.state.get(PLUGINS).catch(() => undefined))?.value
    const s = p.stats
    const isTerminal = e.surface === 'terminal'

    const ask = (prompt: string, pressed: string) => {
      void $.prompt.submit({ text: prompt, asUser: true, consent: `Pressed "${pressed}" in the Skill Finder panel` }).catch(() => {
        $.ui.toast("Couldn't start that. Try typing /skill-finder instead.")
      })
    }
    const copyCommand = async (name: string) => {
      const done = await $.ui.copy({ text: `/${name}`, surface: e.surface })
      $.ui.toast(done.isCopied ? `Copied /${name}. Paste it in the chat box.` : `Type /${name} in the chat box.`)
    }

    // ── Building blocks: one look everywhere ──────────────────────────────
    // Small grey text is only for details; main text keeps full contrast.
    const detail = (t: string) => (
      <Text size="caption" dimColor wrap="truncate-end">
        {t}
      </Text>
    )
    const flip = (k: 'expanded' | 'showAll', id: string) =>
      update($, view, v => ({ ...v, [k]: v[k].includes(id) ? v[k].filter(x => x !== id) : [...v[k], id] }))
    // Room to breathe: sections far apart, rows clearly apart, a label and its detail close together.
    const GAP = { section: isTerminal ? 1 : 'xl', block: isTerminal ? 1 : 'md', tight: isTerminal ? 0 : 'xs' } as const
    const full = (body: string) => (
      <Text size="caption" dimColor wrap="wrap">
        {body}
      </Text>
    )
    // A bordered card: title on the left, an optional badge or button on the right.
    const card = (title: string, right: RenderChildren | null, body: RenderChildren) => (
      <Box flexDirection="column" borderStyle="round" borderColor="promptBorder" paddingX={isTerminal ? 1 : 2} paddingY={isTerminal ? 0 : 2} gap={GAP.block}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="body" weight="semibold" bold>
            {title}
          </Text>
          {right}
        </Box>
        {body}
      </Box>
    )
    // A name on a soft tinted background, so it stands out from its description.
    // Graphical surfaces get a see-through grey that suits light and dark themes.
    const chipBg = isTerminal ? 'userMessageBackground' : '#8080802e'
    const chip = (body: RenderChildren) => (
      <Box backgroundColor={chipBg} paddingX={1} flexShrink={1}>
        {body}
      </Box>
    )
    const chipText = (name: string, dim = false) =>
      chip(
        <Text mono weight="semibold" bold wrap="truncate-end" dimColor={dim}>
          {name}
        </Text>,
      )
    // The app's logo where the surface can draw one; elsewhere a letter tile in its brand color.
    const appIcon = (label: string) => {
      const svg = logoSvg(label)
      return Svg && svg ? <Svg source={svg} alt={`${label} logo`} width={20} height={20} /> : letterTile(label)
    }
    const letterTile = (label: string) => (
      <Box backgroundColor={appColor(label)} width={3} justifyContent="center" flexShrink={0}>
        <Text bold weight="bold" color="#ffffff">
          {label.charAt(0).toUpperCase()}
        </Text>
      </Box>
    )
    // A name that opens to its details: ▸ says there's more, ▾ says it's open.
    const opener = (id: string, name: string, dim?: boolean) =>
      chip(
        <Button key={`row-${id}`} plain onPress={() => flip('expanded', id)}>
          <Text mono weight="semibold" bold dimColor={dim}>
            {name}
          </Text>
          <Text dimColor>{v.expanded.includes(id) ? ' ▾' : ' ▸'}</Text>
        </Button>,
      )
    type RowSpec = { id: string; name: string; status?: string; tone?: Tone | 'suggestion'; sub?: string; showSub?: boolean; dim?: boolean; icon?: RenderChildren; action?: RenderChildren }
    // A list row: [icon] name left, colored status (and any switch) right. Details only once the name is pressed,
    // unless showSub says they matter at a glance (how to fix an app).
    const row = (r: RowSpec) => (
      <Box flexDirection="column" gap={GAP.tight}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="row" gap={1} flexShrink={1} alignItems="center">
            {r.icon}
            {r.sub && !r.showSub ? opener(r.id, r.name, r.dim) : chipText(r.name, r.dim)}
          </Box>
          <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            {r.status && (
              <Text size="caption" color={r.tone} dimColor={r.tone === undefined}>
                {r.tone === undefined ? r.status : `● ${r.status}`}
              </Text>
            )}
            {r.action}
          </Box>
        </Box>
        {r.sub && (r.showSub || v.expanded.includes(r.id)) && full(r.sub)}
      </Box>
    )
    // A big number over a small label.
    const tile = (n: number, label: string) => (
      <Box flexDirection="column" flexGrow={1}>
        <Text size="heading" weight="bold" bold>
          {n}
        </Text>
        {detail(label)}
      </Box>
    )
    // One list open at a time, so the panel never turns into one long scroll.
    const fold = (k: keyof Open, label: string, count: number, warn?: string) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Button key={`fold-${k}`} plain label={`${folds[k] ? '▾' : '▸'}  ${label}`} onPress={() => openOnly(k)} />
        <Text size="caption" color={warn ? 'warning' : undefined} dimColor={!warn}>
          {warn ? `● ${warn}` : `${count}`}
        </Text>
      </Box>
    )
    const openOnly = (k: keyof Open) => update($, open, o => ({ commands: false, plugins: false, services: false, [k]: !o[k] }))
    // An open list: a colored rail down its left edge marks where it starts and ends.
    const list = (k: keyof Open, label: string, body: RenderChildren) => (
      <Box flexDirection="row" gap={isTerminal ? 1 : 'md'} paddingY={1}>
        <Box width={isTerminal ? 1 : 0.3} backgroundColor="suggestion" flexShrink={0} />
        <Box flexDirection="column" gap={GAP.block} flexGrow={1} flexShrink={1}>
          {body}
          <Button key={`close-${k}`} plain dimColor label={`▴ Close ${label.toLowerCase()}`} onPress={() => openOnly(k)} />
        </Box>
      </Box>
    )
    // Long groups show their first few, the rest a press away.
    const capped = <T,>(id: string, items: T[], draw: (x: T) => RenderChildren, cap = CAP) => {
      const all = v.showAll.includes(id)
      return (
        <Box flexDirection="column" gap={GAP.block}>
          {(all ? items : items.slice(0, cap)).map(draw)}
          {items.length > cap && <Button key={`all-${id}`} plain label={all ? 'Show fewer' : `Show all ${items.length}`} onPress={() => flip('showAll', id)} />}
        </Box>
      )
    }

    const footer = (
      <Box flexDirection="row" gap={2} justifyContent="center">
        <Button key="report" plain label="Full report" onPress={() => ask(ASK.report, 'Full report')} />
        <Button key="refresh" plain label={p.isScanning ? 'Scanning…' : '↻ Rescan'} onPress={() => refresh($)} />
      </Box>
    )

    if (!s) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text color={p.error ? 'warning' : undefined}>{p.error || 'Looking at your skills and this project…'}</Text>
          {footer}
        </Box>
      )
    }

    const verdict = health(s)
    const level = load(s.tokens)
    const hints = suggest(text, cmds)
    const usageOf = new Map(s.skillList.map(r => [r[0].slice(1), r]))
    const cmdOf = new Map(cmds.map(c => [c.name, c]))
    // One short tag per problem; the Clean up button is the fix for all of them.
    const tidy = [
      s.neverUsedCount > 0 && `${s.neverUsedCount} never used`,
      s.offTopicCount > 0 && `${s.offTopicCount} not for this project`,
      s.overlaps > 0 && `${s.overlaps} look alike`,
    ].filter((t): t is string => Boolean(t))
    const projectLine = !s.hasProject ? 'No project files yet' : s.project.startsWith('No project') ? '' : s.project
    const recs = recommend(s, cmds)

    // Commands: your own first, Claude Code's built-ins last; most used first inside each group.
    const groups = Object.keys(SOURCE)
      .map(src => {
        const items = cmds.filter(c => c.source === src)
        items.sort((a, b) => (usageOf.get(b.name)?.[4] ?? 0) - (usageOf.get(a.name)?.[4] ?? 0))
        return [src, items] as const
      })
      .filter(([, items]) => items.length > 0)

    // Plugins people chose, switched-on first; Claude Code's own parts become one line.
    const chosenPlugins = (plugins ?? []).filter(pl => pl.scope !== 'builtin').sort((a, b) => Number(b.state === 'enabled') - Number(a.state === 'enabled'))
    const builtinPlugins = (plugins ?? []).length - chosenPlugins.length
    const isOn = (pl: { name: string; state: string }) => v.switching[pl.name] ?? pl.state === 'enabled'
    const unapplied = chosenPlugins.filter(pl => v.switching[pl.name] !== undefined && v.switching[pl.name] !== (pl.state === 'enabled'))
    const switchPlugin = async (name: string, wantOn: boolean) => {
      const id = s.pluginKeys[name] ?? name
      const verb = wantOn ? 'enable' : 'disable'
      try {
        const { text } = await $.command.run({ command: 'plugin', args: `${verb} ${id}` })
        if (/unknown|not found|error|fail|couldn/i.test(text ?? '')) throw new Error(text)
        await update($, view, x => ({ ...x, switching: { ...x.switching, [name]: wantOn } }))
      } catch {
        await copyCommand(`plugin ${verb} ${id}`) // the command couldn't run from here: let the person paste it
      }
    }
    const applyPlugins = async () => {
      await $.command.run({ command: 'reload-plugins' }).catch(() => copyCommand('reload-plugins'))
    }

    const svc = (servers ?? []).map(sv => ({ ...sv, ...serviceName(sv.name, sv.scope) }))
    const needsYou = svc.filter(sv => !sv.isInternal && (sv.state === 'needs-auth' || sv.state === 'failed' || sv.state === 'disabled'))
    const working = svc.filter(sv => !sv.isInternal && !needsYou.includes(sv))
    const internal = svc.filter(sv => sv.isInternal).length
    const serviceRow = (sv: (typeof svc)[number]) => {
      const [state, tone, fix] = SERVER_STATE[sv.state] ?? [sv.state, undefined, '']
      return row({ id: `svc-${sv.name}`, name: sv.label, status: state, tone, sub: fix ? `To fix, ${fix}` : `From ${sv.from}`, showSub: fix !== '', icon: appIcon(sv.label) })
    }

    return (
      <Box flexDirection="column" gap={GAP.section}>
        {pending !== '' && (
          <Box flexDirection="column" borderStyle="round" borderColor="suggestion" paddingX={1} gap={isTerminal ? 0 : 'xs'}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Text weight="semibold" bold color="suggestion">
                Update ready (v{pending})
              </Text>
              <Button key="reload" variant="primary" label="Copy /reload-plugins" onPress={() => copyCommand('reload-plugins')} />
            </Box>
            {detail('Paste it in the chat to switch. No new chat needed.')}
          </Box>
        )}

        {/* Where you are */}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="column" flexShrink={1}>
            <Text size="title" weight="bold" bold wrap="truncate-end">
              {s.dir}
            </Text>
            {projectLine !== '' && detail(projectLine)}
          </Box>
          <Button
            key="brief"
            variant="secondary"
            label={s.brief.exists ? '✎ Update brief' : '✎ Write brief'}
            onPress={() => ask(ASK.brief, s.brief.exists ? 'Update project brief' : 'Write project brief')}
          />
        </Box>

        {/* Find a command: the box itself asks the question */}
        <Box flexDirection="column" gap={GAP.block}>
          <Input
            key="ask"
            placeholder="⌕  What do you want to do?"
            submitLabel="Find"
            onInput={value => void update($, typed, () => value)}
            onSubmit={value => {
              const task = value.trim()
              if (task) ask(ASK.find(task), 'Find')
            }}
          />
          {hints.map(c => (
            <Box flexDirection="column" gap={GAP.tight}>
              <Box flexDirection="row">{chip(<Button key={`hint-${c.name}`} plain label={`/${c.name}`} onPress={() => copyCommand(c.name)} />)}</Box>
              {full(firstSentence(c.description))}
            </Box>
          ))}
          {hints.length > 0 && detail('Click a name to copy it, then paste in the chat.')}
          {hints.length === 0 && text.trim().length >= 3 && detail('No direct match. Press Find and Claude will look deeper.')}
        </Box>

        {/* Is my setup OK? */}
        {card(
          'Your setup',
          <Text size="caption" color={verdict.tone}>
            ● {verdict.label}
          </Text>,
          <Box flexDirection="column" gap={GAP.block}>
            <Box flexDirection="row" gap={2}>
              {tile(s.items, 'skills')}
              {plugins !== undefined && tile(chosenPlugins.filter(isOn).length, 'plugins on')}
              {servers !== undefined && tile(needsYou.length + working.length, 'apps')}
            </Box>
            <Box flexDirection="column" gap={isTerminal ? 0 : 'xs'}>
              <Box backgroundColor="promptBorder" height={isTerminal ? 1 : 0.3} width="100%">
                <Box backgroundColor={level.tone} width={`${level.percent}%`} height={isTerminal ? 1 : 0.3} />
              </Box>
              <Text size="caption">
                <Text color={level.tone} bold>
                  {level.label}
                </Text>
                <Text dimColor> load on every chat</Text>
              </Text>
            </Box>
            {tidy.length > 0 ? (
              <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                <Box flexDirection="row" flexWrap="wrap" gap={1} flexShrink={1}>
                  {tidy.map(t => (
                    <Text size="caption" color="warning">
                      ● {t}
                    </Text>
                  ))}
                </Box>
                <Button key="tips" variant="primary" label="Clean up" onPress={() => ask(ASK.cleanup, 'Clean up')} />
              </Box>
            ) : (
              <Text color="success">✓ Nothing to clean up</Text>
            )}
          </Box>,
        )}

        {/* Recommendations: one card each, saying what it does and why it fits here */}
        <Box flexDirection="column" gap={GAP.block}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="body" weight="semibold" bold>
              Recommended for this project
            </Text>
            {recs.length > 0 && <Text size="caption" dimColor>{`${recs.length}`}</Text>}
          </Box>
          {!s.hasProject && detail('Open a project folder, or write a brief, to see what fits.')}
          {s.hasProject && recs.length === 0 && detail('Nothing stands out yet. A project brief helps.')}
          {capped(
            'recs',
            recs,
            r => (
              <Box flexDirection="column" borderStyle="round" borderColor={r.isInstalled ? 'promptBorder' : 'suggestion'} paddingX={isTerminal ? 1 : 2} paddingY={isTerminal ? 0 : 1} gap={GAP.block}>
                <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                  {r.does !== '' ? opener(`rec-${r.name}`, r.isInstalled ? `/${r.name}` : r.name) : chipText(r.isInstalled ? `/${r.name}` : r.name)}
                  <Text size="caption" color={r.isInstalled ? 'success' : 'suggestion'}>
                    {r.isInstalled ? '✓ You have it' : '+ Plugin to add'}
                  </Text>
                </Box>
                <Text size="caption">
                  <Text bold>Why here: </Text>
                  {r.why}
                </Text>
                {r.does !== '' && v.expanded.includes(`rec-${r.name}`) && full(r.does)}
                <Box flexDirection="row">
                  <Button
                    key={`use-${r.name}`}
                    variant="secondary"
                    label={r.isInstalled ? `Copy /${r.name}` : 'Copy install command'}
                    onPress={() => copyCommand(r.isInstalled ? r.name : `plugin install ${r.name}`)}
                  />
                </Box>
              </Box>
            ),
            3,
          )}
        </Box>

        {/* Everything installed, one list open at a time */}
        <Box flexDirection="column">
          {fold('commands', 'Slash commands', cmds.length)}
          {folds.commands &&
            list(
              'commands',
              'Slash commands',
              groups.map(([src, items]) => (
                <Box flexDirection="column" gap={1}>
                  <Box flexDirection="row" justifyContent="space-between">
                    <Text size="footnote" weight="semibold" bold color="suggestion">
                      {SOURCE[src]} ({items.length})
                    </Text>
                  </Box>
                  {capped(`group-${src}`, items, c => {
                    const u = usageOf.get(c.name)
                    const tag = u === undefined ? '' : u[3] ? 'only when typed' : u[4] > 0 ? `used ${u[4]}× · ${ago(u[5])}` : 'never used'
                    return row({ id: `cmd-${c.name}`, name: `/${c.name}`, status: tag, tone: tag.startsWith('used') ? 'success' : undefined, sub: c.description || 'No description', dim: tag === 'never used' })
                  })}
                </Box>
              )),
            )}

          {plugins !== undefined && fold('plugins', 'Plugins', chosenPlugins.length)}
          {plugins !== undefined &&
            folds.plugins &&
            list(
              'plugins',
              'Plugins',
              <Box flexDirection="column" gap={1}>
                {unapplied.length > 0 && (
                  <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                    <Text size="caption" color="warning">
                      ● {plural(unapplied.length, 'change')} waiting
                    </Text>
                    <Button key="apply-plugins" variant="primary" label="Apply now" onPress={applyPlugins} />
                  </Box>
                )}
                {chosenPlugins.length === 0 && detail('No plugins yet. Browse some with /plugin.')}
                {chosenPlugins.map(pl => {
                  const isOnNow = isOn(pl)
                  const waiting = unapplied.includes(pl)
                  const [state, tone] = waiting ? [isOnNow ? 'On after apply' : 'Off after apply', 'warning' as const] : (PLUGIN_STATE[pl.state] ?? [pl.state, undefined])
                  const n = s.pluginSkills[pl.name]
                  const isSelf = pl.name === 'skill-finder-band'
                  return row({
                    id: `pl-${pl.name}`,
                    name: pl.name,
                    status: state,
                    tone,
                    dim: !isOnNow,
                    sub: isSelf ? 'This panel' : `${n ? `${plural(n, 'skill')} · ` : ''}${WHERE[pl.scope] ?? pl.scope}`,
                    action: isSelf ? undefined : <Button key={`switch-${pl.name}`} variant="secondary" label={isOnNow ? 'Turn off' : 'Turn on'} onPress={() => switchPlugin(pl.name, !isOnNow)} />,
                  })
                })}
                {builtinPlugins > 0 && detail(`+ ${builtinPlugins} built into Claude Code. You can ignore these.`)}
              </Box>,
            )}

          {servers !== undefined && fold('services', 'Connected apps', needsYou.length + working.length, needsYou.length > 0 ? `${needsYou.length} need${needsYou.length === 1 ? 's' : ''} you` : undefined)}
          {servers !== undefined &&
            folds.services &&
            list(
              'services',
              'Connected apps',
              <Box flexDirection="column" gap={1}>
                {needsYou.map(serviceRow)}
                {working.map(serviceRow)}
                {needsYou.length + working.length === 0 && detail('None yet. Plugins often bring some.')}
                {internal > 0 && detail(`+ ${internal} run by Claude Code itself. You can ignore these.`)}
              </Box>,
            )}
        </Box>

        {footer}
      </Box>
    )
  })
}
