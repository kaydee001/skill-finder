import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { Cmd, Panel, Show, Stats, Tab, View } from '../types'
import { LOGOS } from './logos'

const PANE = 'skill-finder'
const TITLE = 'Skill Finder'
const COMMAND = 'skill-finder-panel'
// Remembered across sessions: once hidden, it stays hidden until unhidden.
// The panel opens by itself only the first time, when you pinned it with /skill-finder-panel on,
// or when this project recommends plugins you don't have. The tip card above the chat box is the everyday part.
const PINNED_KEY = 'panelPinned'
const SEEN_KEY = 'panelSeen'

// The shape tag declines what an older version stored, which outlives a reload.
const panel = atom({ plugin: 'skill-finder-band', key: 'panel' } as const, { stats: null, error: '', isScanning: false } as Panel, {
  shape: 'panel-5',
})
// Which tab is showing: one thing at a time, so the panel never turns into one long scroll.
const current = atom({ plugin: 'skill-finder-band', key: 'tab' } as const, 'home' as Tab)
const commands = atom({ plugin: 'skill-finder-band', key: 'commands' } as const, [] as Cmd[])
const typed = atom({ plugin: 'skill-finder-band', key: 'typed' } as const, '')
const filter = atom({ plugin: 'skill-finder-band', key: 'filter' } as const, '')
// What is in the chat box right now, and the draft the person closed the tip card on.
// Which commands the Commands tab shows: all, never used, or only-when-typed.
const showAtom = atom({ plugin: 'skill-finder-band', key: 'show' } as const, 'all' as Show)
const draft = atom({ plugin: 'skill-finder-band', key: 'draft' } as const, '')
const quietFor = atom({ plugin: 'skill-finder-band', key: 'quietFor' } as const, '')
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

// Runs the script that ships inside this plugin; an older hand-copied skill in ~/.claude/skills is the fallback.
const codeFor = (args: string[], root: string) =>
  `import runpy,os,sys; sys.argv=["sf", *${JSON.stringify(args)}]; ` +
  `p=${JSON.stringify(`${root}/skills/skill-finder/scripts/sf.py`)}; ` +
  'p=p if os.path.exists(p) else os.path.expanduser("~/.claude/skills/skill-finder/scripts/sf.py"); ' +
  'runpy.run_path(p, run_name="__main__")'

/** Runs the script with these arguments under the first Python that answers with JSON; undefined if none does. */
async function runScript($: EngineInterface, args: string[]): Promise<unknown> {
  const cwd = await $.session.cwd()
  for (const py of ['python', 'python3', 'py']) {
    const r = await $.process.run([py, '-c', codeFor(args, $.plugin.root)], { cwd, timeoutMs: 20000 }).catch(() => undefined)
    if (r === undefined || r.exitCode !== 0) continue
    try {
      return JSON.parse(r.stdout)
    } catch {
      // not JSON: try the next interpreter
    }
  }
  return undefined
}

/** Turns skills' loading into every chat off (they still run when typed) or back on; the script backs each file up first. */
async function setManual($: EngineInterface, names: string[], off: boolean): Promise<string[]> {
  const r = (await runScript($, ['manual', off ? 'off' : 'on', ...names.map(n => `/${n}`)])) as { done?: string[] } | undefined
  await refresh($)
  return r?.done ?? []
}

async function loadCommands($: EngineInterface): Promise<void> {
  const list = await $.command.list().catch(() => [])
  await update($, commands, () => list.map(c => ({ name: c.name, description: c.description, source: c.source, plugin: c.plugin })))
}

async function refresh($: EngineInterface): Promise<void> {
  await update($, panel, p => ({ ...p, isScanning: true }))
  void checkVersion($).catch(() => undefined)
  void loadCommands($).catch(() => undefined)
  const stats = (await runScript($, ['stats'])) as Stats | undefined
  if (stats) {
    await update($, panel, p => ({ ...p, stats, error: '', isScanning: false }))
    return
  }
  await update($, panel, p => ({
    ...p,
    isScanning: false,
    error: "Couldn't scan your skills. Skill Finder needs Python installed and the skill-finder skill in ~/.claude/skills.",
  }))
}

const show = async ($: EngineInterface) => {
  await $.store.set(PINNED_KEY, true)
  return $.ui.open({ id: PANE, title: TITLE })
}

const hide = async ($: EngineInterface) => {
  await $.store.set(PINNED_KEY, false)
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
/** The floating card's picks: quiet for short drafts, slash commands already typed, and a draft whose card was closed. */
export function tipsFor(text: string, list: Cmd[], closed = ''): Cmd[] {
  if (text.length < 6 || text.startsWith('/') || (closed !== '' && text.startsWith(closed))) return []
  return suggest(text, list)
}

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

/** A short badge and a plain reason for a pick, from the script's longer "why". */
export function tagOf(r: Rec): { tag: string; why: string } {
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  const brief = /^Listed in your project brief:?\s*(.*)$/.exec(r.why)
  if (brief) return { tag: 'In your brief', why: cap(brief[1] ?? '') }
  const made = /^Made for (.+?), which this project uses$/.exec(r.why)
  if (made) return { tag: `For ${made[1]}`, why: firstSentence(r.does) }
  if (!r.isInstalled) return { tag: 'Plugin to add', why: r.why }
  if (/plugin/i.test(r.why) && /folder/i.test(r.why)) return { tag: 'Plugin project', why: 'Helps you build and fix Claude Code plugins like this one.' }
  if (/skill/i.test(r.why) && /folder/i.test(r.why)) return { tag: 'Skill project', why: 'Helps you write and test Claude Code skills like this one.' }
  return { tag: 'Fits here', why: r.why }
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

// How much of every chat the skills take, in words: the level already says if that is good.
const SHARE: Record<string, string> = { Light: 'a small part', Medium: 'a fair part', Heavy: 'a big part' }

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
// Named by skill, not by slash command: from the plugin it is /skill-finder-band:skill-finder, hand-copied it is /skill-finder.
export const ASK = {
  report: 'Use the skill-finder skill to give me the full report for this project.',
  cleanup: 'Use the skill-finder skill to show me how to clean up my skills setup, in plain words.',
  brief: 'Use the skill-finder skill in brief mode to write the project brief (PROJECT_BRIEF.md) for this project.',
  find: (task: string) => `Use the skill-finder skill to find the best skill for this: ${task}`,
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // Runs again on every /reload-plugins: from here the engine's own on/off is the truth, so no switch stays "waiting".
    await update($, view, x => ({ ...x, switching: {} }))
    await checkVersion($)
    stopWatch ??= $.clock.every(30000, () => void checkVersion($).catch(() => undefined))
    await $.command.register({
      name: COMMAND,
      description: 'Show or hide the Skill Finder side panel; on keeps it open in every chat (on | off; no argument toggles)',
      argumentHint: '[on | off]',
    })
    const pinned = (await $.store.get(PINNED_KEY).catch(() => undefined)) === true
    const seen = (await $.store.get(SEEN_KEY).catch(() => undefined)) === true
    if (pinned || !seen) {
      void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
      await $.store.set(SEEN_KEY, true).catch(() => undefined)
    }
    void refresh($).then(async () => {
      const wants = (await read($, panel)).stats?.projectWants ?? []
      if (wants.some(([, have]) => !have)) void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined) // something here needs you
    }).catch(() => undefined) // the session may end before the scan does
    return result
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    const wantOpen = arg === 'on' ? true : arg === 'off' ? false : !(await isOpen($))
    if (wantOpen) {
      await show($)
      void refresh($)
      return { text: 'Skill Finder panel shown, and it will open in every chat. Hide it with the close mark at its top or /skill-finder-panel off.' }
    }
    await hide($)
    return { text: 'Skill Finder panel hidden. Tips still show above the chat box as you type. Bring the panel back with /skill-finder-panel.' }
  })

  // The floating tip card: follow what is typed in the chat box.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    await update($, draft, () => box.text)
    return box
  })
  on('prompt.change', async ($, e, next) => {
    const result = await next(e)
    await update($, draft, () => e.text)
    return result
  })
  on('prompt.submit', async ($, e, next) => {
    await update($, draft, () => '')
    await update($, quietFor, () => '')
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const text = (await read($, draft)).trim()
    const closed = await read($, quietFor)
    const tips = e.props.hasSurvey ? [] : tipsFor(text, await read($, commands), closed)
    if (tips.length === 0) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isTerminal = e.surface === 'terminal'
    const hue = '#4cc9e0' // the Commands tab's color: these are commands
    return (
      <Box flexDirection="row" backgroundColor={isTerminal ? 'userMessageBackground' : `${hue}14`} borderStyle={isTerminal ? undefined : 'round'} borderColor={`${hue}55`}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} paddingX={isTerminal ? 1 : 'md'} paddingY={isTerminal ? 0 : 'sm'} gap={isTerminal ? 0 : 'xs'}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Text size="caption" weight="semibold" bold color={hue}>
              Could help with this
            </Text>
            <Button key="tips-close" plain dimColor label="Hide" onPress={() => update($, quietFor, () => text)} />
          </Box>
          {tips.map(c => (
            <Box flexDirection="row" gap={1} alignItems="center">
              <Button key={`tip-${c.name}`} variant="secondary" label={`/${c.name}`} onPress={() => void $.prompt.fill({ text: `/${c.name} ${text}` })} />
              <Text size="caption" dimColor wrap="truncate-end">
                {firstSentence(c.description)}
              </Text>
            </Box>
          ))}
          <Text size="caption" dimColor>
            Press one to put it in front of your message.
          </Text>
        </Box>
      </Box>
    )
  })

  // Closing the pane by its own close mark counts as hiding it, so it stays closed next session too.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await $.store.set(PINNED_KEY, false)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Input } = els
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined // the terminal draws no Svg: it keeps the letter tile
    const p = await read($, panel)
    const tab = await read($, current)
    const cmds = await read($, commands)
    const text = await read($, typed)
    const needle = await read($, filter)
    const showing = await read($, showAtom)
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
    // Puts the command in the chat box, ready to send; copies it where the box can't be reached.
    const useCommand = async (name: string) => {
      const done = await $.prompt.fill({ text: `/${name} ` }).catch(() => ({ isFilled: false }))
      if (!done.isFilled) await copyCommand(name)
    }
    const copyCommand = async (name: string) => {
      const done = await $.ui.copy({ text: `/${name}`, surface: e.surface })
      $.ui.toast(done.isCopied ? `Copied /${name}. Paste it in the chat box.` : `Type /${name} in the chat box.`)
    }

    // ── Building blocks: quiet rows, few boxes ─────────────────────────────
    // Room to breathe: sections far apart, rows clearly apart, a label and its detail close together.
    const GAP = { section: isTerminal ? 1 : 'lg', block: isTerminal ? 1 : 'sm', tight: isTerminal ? 0 : 'xs' } as const
    const PAD = isTerminal ? 1 : 'md' // inside a card or tile
    const RULE = isTerminal ? 'promptBorder' : '#2b2b2b'
    const tint = isTerminal ? 'userMessageBackground' : '#8080801f'
    // Each tab has its own color, so you always know where you are: its tab line, group labels and card edges.
    // None is green, amber or red: those stay for good, needs a look and broken.
    const HUE: Record<Tab, string> = { home: '#7aa2ff', commands: '#4cc9e0', plugins: '#b48cf2', apps: '#f08fb0' }
    const wash = (hue: string) => (isTerminal ? tint : `${hue}14`) // the same color, barely there, behind a card
    const detail = (t: string) => (
      <Text size="caption" dimColor wrap="truncate-end">
        {t}
      </Text>
    )
    const full = (body: string) => (
      <Text size="caption" dimColor wrap="wrap">
        {body}
      </Text>
    )
    const heading = (t: string, right?: RenderChildren) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text weight="semibold" bold>
          {t}
        </Text>
        {right}
      </Box>
    )
    const groupLabel = (t: string) => (
      <Text size="caption" weight="semibold" bold color={HUE[tab]}>
        {t}
      </Text>
    )
    const flip = (k: 'expanded' | 'showAll', id: string) =>
      update($, view, x => ({ ...x, [k]: x[k].includes(id) ? x[k].filter(y => y !== id) : [...x[k], id] }))
    const mono = (t: string, dim?: boolean) => (
      <Text mono wrap="truncate-end" dimColor={dim}>
        {t}
      </Text>
    )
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
    // One card of the deck: a soft tint, the title line, then what it is in plain words.
    const card = (children: RenderChildren, hue: string = HUE[tab]) => (
      <Box flexDirection="column" backgroundColor={wash(hue)} borderStyle={isTerminal ? undefined : 'round'} borderColor={`${hue}40`} paddingX={PAD} paddingY={isTerminal ? 0 : PAD} gap={GAP.tight}>
        {children}
      </Box>
    )
    const pill = (t: string, tone?: Tone | 'suggestion' | string) => (
      <Box borderStyle="round" borderColor={tone ?? 'promptBorder'} paddingX={1} flexShrink={0}>
        <Text size="caption" color={tone} dimColor={tone === undefined}>
          {t}
        </Text>
      </Box>
    )
    const titleLine = (left: RenderChildren, right?: RenderChildren) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Box flexDirection="row" gap={1} flexShrink={1} alignItems="center">
          {left}
        </Box>
        {right}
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
        <Button key="report" plain label="Ask Claude for a full report" onPress={() => ask(ASK.report, 'Full report')} />
        <Button key="refresh" plain label={p.isScanning ? 'Scanning…' : 'Rescan'} onPress={() => refresh($)} />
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

    const level = load(s.tokens)
    const hints = suggest(text, cmds)
    const usageOf = new Map(s.skillList.map(r => [r[0].slice(1), r]))
    const tidyCount = s.neverUsedCount + s.offTopicCount + s.overlaps
    const projectLine = !s.hasProject ? 'No project files yet' : s.project.startsWith('No project') ? '' : s.project
    const recs = recommend(s, cmds)
    const mostUsed = s.skillList.filter(r => r[4] > 0).sort((a, b) => b[4] - a[4]).slice(0, 5).map(r => r[0].slice(1))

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
        const { text: said } = await $.command.run({ command: 'plugin', args: `${verb} ${id}` })
        if (/unknown|not found|error|fail|couldn/i.test(said ?? '')) throw new Error(said)
        await update($, view, x => ({ ...x, switching: { ...x.switching, [name]: wantOn } }))
      } catch {
        // the command couldn't run from here: say so, and let the person paste it
        const done = await $.ui.copy({ text: `/plugin ${verb} ${id}`, surface: e.surface })
        $.ui.toast(`Couldn't switch ${name} from here. ${done.isCopied ? 'Copied the command: paste it in the chat box.' : `Type /plugin ${verb} ${id} in the chat box.`}`)
      }
    }
    // What this project recommends (its .claude/settings.json), and adding to that list.
    const missing = (s.projectWants ?? []).filter(([, have]) => !have).map(([id]) => id)
    const inProject = new Set((s.projectWants ?? []).map(([id]) => id))
    const projectSkills = new Set(s.skillList.filter(r => r[2] === 'project').map(r => r[0].slice(1)))
    const cmdByName = new Map(cmds.map(c => [c.name, c]))
    /** What "Add to this project" would add for a command or plugin, or undefined when it can't be shared. */
    const shareIdFor = (name: string, plugin?: string): string | undefined => {
      if (!plugin && usageOf.get(name)?.[2] === 'user' && !projectSkills.has(name)) return `/${name}`
      const key = s.pluginKeys[plugin ?? cmdByName.get(name)?.plugin ?? '']
      return key && !key.endsWith('@synced') && !inProject.has(key) ? key : undefined
    }
    const share = async (id: string) => {
      const r = (await runScript($, ['share', id])) as { message?: string } | undefined
      $.ui.toast(r?.message ?? "Couldn't add that to this project.")
      await refresh($)
    }
    const installPlugin = async (id: string) => {
      try {
        const { text: said } = await $.command.run({ command: 'plugin', args: `install ${id}` })
        if (/unknown|not found|error|fail|couldn/i.test(said ?? '')) throw new Error(said)
        $.ui.toast(`Installing ${id.split('@')[0]}. Press Apply when you're done to load it.`)
      } catch {
        await copyCommand(`plugin install ${id}`)
      }
    }
    const applyPlugins = async () => {
      await $.command.run({ command: 'reload-plugins' }).catch(() => copyCommand('reload-plugins'))
    }

    const svc = (servers ?? []).map(sv => ({ ...sv, ...serviceName(sv.name, sv.scope) }))
    const needsYou = svc.filter(sv => !sv.isInternal && (sv.state === 'needs-auth' || sv.state === 'failed' || sv.state === 'disabled'))
    const working = svc.filter(sv => !sv.isInternal && !needsYou.includes(sv))
    const internal = svc.filter(sv => sv.isInternal).length

    // ── Tabs ──────────────────────────────────────────────────────────────
    const TABS: [Tab, string, string, boolean][] = [
      ['home', 'For you', '', false],
      ['commands', 'Commands', `${cmds.length}`, false],
      ['plugins', 'Plugins', plugins ? `${chosenPlugins.length}` : '', false],
      ['apps', 'Apps', needsYou.length > 0 ? `· ${needsYou.length} to fix` : `${working.length}`, needsYou.length > 0],
    ]
    const tabBar = (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={isTerminal ? 2 : 'md'}>
          {TABS.map(([id, label, count, warn]) => (
            <Box flexDirection="column" gap={GAP.tight}>
              <Button key={`tab-${id}`} plain dimColor={tab !== id} label={count ? `${label} ${count}` : label} onPress={() => update($, current, () => id)} />
              <Box height={isTerminal ? 1 : 0.2} width="100%" backgroundColor={tab === id ? (warn ? 'warning' : HUE[id]) : undefined} />
            </Box>
          ))}
        </Box>
        <Box height={isTerminal ? 0 : 0.1} width="100%" backgroundColor={RULE} />
      </Box>
    )

    const homeTab = (
      <Box flexDirection="column" gap={GAP.section}>
        <Box flexDirection="column" gap={GAP.block}>
          <Input
            key="ask"
            placeholder="What do you want to do?"
            submitLabel="Find"
            onInput={value => void update($, typed, () => value)}
            onSubmit={value => {
              const task = value.trim()
              if (task) ask(ASK.find(task), 'Find')
            }}
          />
          {hints.map(c => (
            <Box flexDirection="column" gap={GAP.tight}>
              <Box flexDirection="row">
                <Button key={`hint-${c.name}`} plain label={`/${c.name}`} onPress={() => useCommand(c.name)} />
              </Box>
              {full(firstSentence(c.description))}
            </Box>
          ))}
          {hints.length > 0 && detail('Press a name to put it in the chat box.')}
          {hints.length === 0 && text.trim().length >= 3 && detail('No direct match. Press Find and Claude will look deeper.')}
        </Box>

        {missing.length > 0 &&
          card(
            [
              titleLine(<Text weight="semibold" bold>This project recommends</Text>, detail(plural(missing.length, 'plugin'))),
              <Text size="caption" wrap="wrap">
                Someone listed these in this project's settings, and you don't have them yet.
              </Text>,
              ...missing.map(id =>
                titleLine(
                  <Text mono wrap="truncate-end">{id.split('@')[0]}</Text>,
                  <Button key={`install-${id}`} variant="primary" label="Install" onPress={() => installPlugin(id)} />,
                ),
              ),
              <Box flexDirection="row">
                <Button key="apply-recs" plain label="Apply after installing" onPress={applyPlugins} />
              </Box>,
            ],
            HUE.home,
          )}

        {card(
          [
            titleLine(
              <Text weight="semibold" bold color={level.tone}>
                {`${level.label} setup`}
              </Text>,
              detail(plural(s.items, 'skill')),
            ),
            <Text size="caption" wrap="wrap">
              {`Your skills take ${SHARE[level.label] ?? 'some'} of every chat. ${tidyCount > 0 ? `${plural(tidyCount, 'thing')} could be tidied.` : 'Nothing to tidy.'}`}
            </Text>,
            tidyCount > 0 && (
              <Box flexDirection="row">
                <Button key="tips" variant="secondary" label="Ask Claude to help tidy" onPress={() => ask(ASK.cleanup, 'Clean up')} />
              </Box>
            ),
          ],
          HUE.home,
        )}

        <Box flexDirection="column" gap={GAP.block}>
          {heading(
            'Picked for this project',
            <Button
              key="brief"
              plain
              label={s.brief.exists ? 'Update brief' : 'Write brief'}
              onPress={() => ask(ASK.brief, s.brief.exists ? 'Update project brief' : 'Write project brief')}
            />,
          )}
          {recs.length === 0 && detail(s.hasProject ? 'Nothing stands out yet. A project brief helps.' : 'Open a project folder, or write a brief, to see what fits.')}
          {capped(
            'recs',
            recs,
            r => {
              const { tag, why } = tagOf(r)
              const shown = r.isInstalled ? `/${r.name}` : r.name
              const isOpen = v.expanded.includes(`rec-${r.name}`)
              return card(
                <Box flexDirection="column" gap={GAP.block}>
                  <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                    <Text mono weight="semibold" bold wrap="truncate-end">
                      {shown}
                    </Text>
                    {pill(tag, r.isInstalled ? undefined : HUE.home)}
                  </Box>
                  {why !== '' && (
                    <Text size="caption" wrap="wrap" maxLines={2}>
                      {why}
                    </Text>
                  )}
                  {isOpen && r.does !== '' && full(r.does)}
                  <Box flexDirection="row" gap={1}>
                    <Button
                      key={`use-${r.name}`}
                      variant="primary"
                      label={r.isInstalled ? 'Use it' : 'Copy install command'}
                      onPress={() => (r.isInstalled ? useCommand(r.name) : copyCommand(`plugin install ${r.name}`))}
                    />
                    {r.does !== '' && <Button key={`does-${r.name}`} plain label={isOpen ? 'Hide details' : 'What it does'} onPress={() => flip('expanded', `rec-${r.name}`)} />}
                    {r.isInstalled && shareIdFor(r.name) && <Button key={`share-${r.name}`} plain label="Add to this project" onPress={() => share(shareIdFor(r.name)!)} />}
                  </Box>
                </Box>,
                HUE.home,
              )
            },
            3,
          )}
        </Box>

        {mostUsed.length > 0 && (
          <Box flexDirection="column" gap={GAP.block}>
            {heading('You use most')}
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {mostUsed.map(name => (
                <Button key={`top-${name}`} variant="secondary" label={`/${name}`} onPress={() => useCommand(name)} />
              ))}
            </Box>
          </Box>
        )}
      </Box>
    )

    // What you can type: find one, see what it does, see if you ever use it.
    const words = needle.toLowerCase().split(/\s+/).filter(Boolean)
    const matches = (c: Cmd) => words.every(w => `${c.name} ${c.description}`.toLowerCase().includes(w))
    const usage = (name: string) => {
      const u = usageOf.get(name)
      return u === undefined ? '' : u[3] ? 'Runs only when you type it' : u[4] > 0 ? `Used ${u[4]}× · last ${ago(u[5])}` : 'Never used'
    }
    const SHOWS: [Show, string, (c: Cmd) => boolean][] = [
      ['all', 'All', () => true],
      ['never', 'Never used', c => usage(c.name) === 'Never used'],
      ['manual', 'Only when typed', c => usage(c.name) === 'Runs only when you type it'],
    ]
    const keep = SHOWS.find(([id]) => id === showing)?.[2] ?? (() => true)
    const shownGroups = groups.map(([src, items]) => [src, items.filter(c => matches(c) && keep(c))] as const).filter(([, items]) => items.length > 0)
    const switchable = new Set(s.canSwitch.map(c => c.slice(1)))
    const neverMine = cmds.filter(c => switchable.has(c.name) && usage(c.name) === 'Never used').map(c => c.name)
    const switchSkills = async (names: string[], off: boolean) => {
      const done = await setManual($, names, off)
      await update($, view, x => ({ ...x, expanded: x.expanded.filter(id => id !== 'confirm-never') }))
      const what = done.length === 1 ? (done[0] ?? "") : plural(done.length, "skill")
      $.ui.toast(
        done.length === 0
          ? "Couldn't change that. Press Ask Claude to help tidy on For you instead."
          : off
            ? `Turned off ${what}. New chats won't load ${done.length === 1 ? 'it' : 'them'}, and you can still type ${done.length === 1 ? 'it' : 'them'}. A copy is saved in skill-finder-backups.`
            : `Turned ${what} back on. New chats will load ${done.length === 1 ? 'it' : 'them'} again.`,
      )
    }
    const isConfirming = v.expanded.includes('confirm-never')
    const commandCard = (c: Cmd) => {
      const said = usage(c.name)
      const short = firstSentence(c.description || 'No description')
      const hasMore = c.description.length > short.length
      const isOpen = v.expanded.includes(`cmd-${c.name}`)
      return card([
        titleLine(
          <Text mono weight="semibold" bold wrap="truncate-end" dimColor={said === 'Never used'}>{`/${c.name}`}</Text>,
          <Button key={`copy-${c.name}`} variant="secondary" label="Use" onPress={() => useCommand(c.name)} />,
        ),
        <Text size="caption" wrap="wrap" maxLines={isOpen ? undefined : 2}>
          {isOpen ? c.description : short}
        </Text>,
        (said !== '' || hasMore) && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            {said !== '' ? detail(said) : <Box />}
            <Box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
              {hasMore && <Button key={`row-cmd-${c.name}`} plain dimColor label={isOpen ? 'Less' : 'More'} onPress={() => flip('expanded', `cmd-${c.name}`)} />}
              {switchable.has(c.name) && (
                <Button
                  key={`off-${c.name}`}
                  plain
                  label={said === 'Runs only when you type it' ? 'Turn on' : 'Turn off'}
                  onPress={() => switchSkills([c.name], said !== 'Runs only when you type it')}
                />
              )}
            </Box>
          </Box>
        ),
      ])
    }
    const commandsTab = (
      <Box flexDirection="column" gap={GAP.section}>
        <Box flexDirection="column" gap={GAP.block}>
          <Input key="filter" placeholder="Find a command" submitLabel="Find" onInput={value => void update($, filter, () => value)} onSubmit={value => void update($, filter, () => value)} />
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            {SHOWS.map(([id, label, test]) => {
              const n = id === 'all' ? cmds.length : cmds.filter(test).length
              return <Button key={`show-${id}`} variant={showing === id ? 'primary' : 'secondary'} label={`${label} ${n}`} onPress={() => update($, showAtom, () => id)} />
            })}
          </Box>
        </Box>
        {showing === 'never' &&
          neverMine.length > 0 &&
          card([
            <Text size="caption" wrap="wrap">
              {`${plural(neverMine.length, 'skill')} of your own load into every chat, but you've never used them. Turning one off frees that room. You can still type it any time, and turn it back on here.`}
            </Text>,
            <Box flexDirection="row" gap={1}>
              <Button
                key="off-never"
                variant={isConfirming ? 'primary' : 'secondary'}
                label={isConfirming ? `Yes, turn off ${neverMine.length}` : `Turn off all ${neverMine.length}`}
                onPress={() => (isConfirming ? switchSkills(neverMine, true) : flip('expanded', 'confirm-never'))}
              />
              {isConfirming && <Button key="off-never-cancel" plain label="Cancel" onPress={() => flip('expanded', 'confirm-never')} />}
            </Box>,
          ])}
        {shownGroups.length === 0 &&
          detail(words.length > 0 ? `Nothing called "${needle.trim()}". Try another word.` : showing !== 'all' ? 'None here. Nice.' : 'Loading your commands…')}
        {shownGroups.map(([src, items]) => (
          <Box flexDirection="column" gap={GAP.block}>
            {groupLabel(`${SOURCE[src]} · ${items.length}`)}
            {capped(`group-${src}`, items, commandCard, words.length > 0 || showing !== 'all' ? 20 : CAP)}
          </Box>
        ))}
      </Box>
    )

    const pluginsTab = (
      <Box flexDirection="column" gap={GAP.block}>
        {unapplied.length > 0 && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} backgroundColor={tint} paddingX={1}>
            <Text size="caption" color="warning">
              {plural(unapplied.length, 'change')} waiting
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
          return card([
            titleLine(
              <Text mono weight="semibold" bold wrap="truncate-end" dimColor={!isOnNow}>{pl.name}</Text>,
              pill(state, waiting ? tone : tone === 'error' ? 'error' : isOnNow ? 'success' : undefined),
            ),
            detail(isSelf ? 'This panel. It stays on.' : `${n ? `Adds ${plural(n, 'skill')} · ` : ''}${WHERE[pl.scope] ?? pl.scope}`),
            !isSelf && (
              <Box flexDirection="row" gap={1} alignItems="center">
                <Button key={`switch-${pl.name}`} variant="secondary" label={isOnNow ? 'Turn off' : 'Turn on'} onPress={() => switchPlugin(pl.name, !isOnNow)} />
                {shareIdFor('', pl.name) && <Button key={`share-pl-${pl.name}`} plain label="Add to this project" onPress={() => share(shareIdFor('', pl.name)!)} />}
              </Box>
            ),
          ])
        })}
        {builtinPlugins > 0 && detail(`+ ${builtinPlugins} built into Claude Code. You can ignore these.`)}
      </Box>
    )

    const appRow = (sv: (typeof svc)[number]) => {
      const [state, tone, fix] = SERVER_STATE[sv.state] ?? [sv.state, undefined, '']
      return card([
        titleLine([appIcon(sv.label), <Text weight="semibold" bold>{sv.label}</Text>], pill(state, tone)),
        fix ? <Text size="caption" color="warning" wrap="wrap">{`To fix, ${fix}`}</Text> : detail(`From ${sv.from}`),
      ])
    }
    const appsTab = (
      <Box flexDirection="column" gap={GAP.block}>
        {needsYou.map(appRow)}
        {working.map(appRow)}
        {needsYou.length + working.length === 0 && detail('None yet. Plugins often bring some.')}
        {internal > 0 && detail(`+ ${internal} run by Claude Code itself. You can ignore these.`)}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={GAP.section}>
        {pending !== '' && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} backgroundColor={tint} paddingX={1}>
            <Text size="caption" color="suggestion">
              Update ready (v{pending})
            </Text>
            <Button key="reload" variant="primary" label="Copy /reload-plugins" onPress={() => copyCommand('reload-plugins')} />
          </Box>
        )}

        {/* Where you are */}
        <Box flexDirection="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
          <Box flexDirection="column" flexShrink={1} gap={GAP.tight}>
            <Text size="title" weight="bold" bold wrap="truncate-end">
              {s.dir}
            </Text>
            {projectLine !== '' && detail(projectLine)}
          </Box>
        </Box>

        {tabBar}
        {tab === 'home' && homeTab}
        {tab === 'commands' && commandsTab}
        {tab === 'plugins' && (plugins !== undefined ? pluginsTab : detail('Loading your plugins…'))}
        {tab === 'apps' && (servers !== undefined ? appsTab : detail('Loading your apps…'))}

        {footer}
      </Box>
    )
  })
}
