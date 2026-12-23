import { expect, test } from 'claude-code/testing'
import type { CommandInfo, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { appColor, health, load, logoSvg, recommend, serviceName, suggest, tipsFor } from '../hooks/register'

const PANE = {
  plugin: 'skill-finder-band',
  component: 'Pane',
  requestId: 'skill-finder',
  props: { title: 'Skill Finder', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const STATS = {
  project: 'React Native · Expo · TypeScript',
  dir: 'CashFlow',
  items: 91,
  skills: 86,
  manual: 5,
  commands: 0,
  tokens: 10145,
  heaviest: [['/anatomy', 256]],
  overlaps: 3,
  overlapPairs: ['/anthropic-skills:built-in-browser ~ /anthropic-skills:chrome-browser'],
  hasProject: true,
  fits: [
    ['/animate-expo', 'Build animations in React Native and Expo.', 'Made for Expo, which this project uses'],
    ['/simplify', '', 'Listed in your project brief: tidy the code'],
    ['/not-here', '', 'Listed in your project brief'],
  ],
  fitsCount: 38,
  offTopic: ['/write-swift'],
  offTopicCount: 1,
  offTopicTokens: 123,
  brief: { file: 'PROJECT_BRIEF.md', exists: false },
  suggest: [['shipcheck', 'App Store rejection-risk checker for Expo apps.', 'Made for Expo projects like this one']],
  pluginKeys: { engineering: 'engineering@synced', unslop: 'unslop@heydamir' },
  canSwitch: ['/animate-expo', '/review-animations'],
  skillList: [
    ['/animate-expo', 'Build animations in React Native and Expo.', 'user', false, 0, null],
    ['/review-animations', 'Reviews animation code.', 'user', true, 0, null],
    ['/engineering:debug', 'Structured debugging session.', 'plugin:engineering', false, 7, 2],
  ],
  pluginSkills: { engineering: 10 },
  neverUsed: ['/mobile-native', '/choreograph'],
  neverUsedCount: 27,
  neverUsedTokens: 2177,
  accountNeverUsed: 14,
}

const ENGINE = {
  servers: [
    { name: 'expo', scope: 'plugin', state: 'connected' },
    { name: 'plugin:engineering:slack', scope: 'plugin', state: 'needs-auth' },
    { name: 'claude.ai Google Drive', scope: 'claudeai', state: 'connected' },
    { name: 'claude-vscode', scope: 'sdk', state: 'connected' },
  ],
  plugins: [
    { name: 'engineering', scope: 'synced', state: 'enabled' },
    { name: 'unslop', scope: 'user', state: 'disabled' },
    { name: 'cc-plugin-telemetry', scope: 'builtin', state: 'enabled' },
  ],
}

const COMMANDS: CommandInfo[] = [
  { name: 'compact', description: 'Clear conversation history but keep a summary in context', source: 'builtin' },
  { name: 'mcp', description: 'Manage MCP servers', source: 'builtin' },
  { name: 'simplify', description: 'Review the changed code for reuse, simplification and efficiency', source: 'builtin' },
  { name: 'engineering:debug', description: 'Structured debugging session: reproduce, isolate, diagnose, and fix', source: 'plugin', plugin: 'engineering' },
  { name: 'engineering:testing-strategy', description: 'Design test strategies and test plans', source: 'plugin', plugin: 'engineering' },
  { name: 'review-animations', description: 'Reviews animation and motion code', source: 'user' },
  { name: 'animate-expo', description: 'Build animations in React Native and Expo', source: 'user' },
]

const SURFACES = ['terminal', 'desktop', 'vscode'] as const

/** The script's answer, and the engine's live servers and plugins. */
const world = (on: On, stats: object = STATS) => {
  on('session.cwd', () => ({ value: '/' }))
  on('command.list', () => ({ value: COMMANDS }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: JSON.stringify(stats), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  // The engine's own values: answered here, everything else passes to the kit's state.
  on('state.get', { plugin: 'engine', key: 'servers' }, () => ({ value: { value: ENGINE.servers, version: 1 } }))
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: ENGINE.plugins, version: 1 } }))
}

/** Records what each button asks Claude, and with what consent. */
const prompts = (on: On) => {
  // Consent words reach no hook by design, so only the text is checked.
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  return sent
}

const scanned = async ($: Engine, surface: (typeof SURFACES)[number] = 'desktop') => {
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'refresh' })
  return ui
}

test('panel says it is looking before stats arrive, on every surface', async ($, on) => {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Looking at your skills/ }))?.text).toBeTruthy()
    await ui.unmount()
  }
})

test('after a scan it shows the project, what fits, what to add and a plain verdict, on every surface', async ($, on) => {
  world(on)
  for (const surface of SURFACES) {
    const ui = await scanned($, surface)
    expect((await ui.find({ type: 'Text', text: /React Native · Expo/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /\/animate-expo/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /shipcheck/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Button', text: /^Ask Claude to help tidy$/ }))?.text).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /could be tidied/ }))?.text).toBeTruthy()
    await ui.unmount()
  }
})

test('a lean setup with no issues reads "all tidy"', async ($, on) => {
  world(on, { ...STATS, overlaps: 0, overlapPairs: [], offTopic: [], offTopicCount: 0, offTopicTokens: 0, neverUsed: [], neverUsedCount: 0, neverUsedTokens: 0, tokens: 3000 })
  const ui = await scanned($)
  expect((await ui.find({ type: 'Text', text: /Nothing to tidy/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('an empty folder says so instead of listing fits', async ($, on) => {
  world(on, { ...STATS, hasProject: false, fits: [], fitsCount: 0, suggest: [] })
  const ui = await scanned($)
  expect((await ui.find({ type: 'Text', text: /Open a project folder/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('Write project brief asks Claude to write it, as the person', async ($, on) => {
  world(on)
  const sent = prompts(on)
  const ui = await scanned($)
  await ui.press({ key: 'brief' })
  expect(sent[0]).toContain('skill-finder skill in brief mode')
  await ui.unmount()
})

test('an existing brief offers to update it', async ($, on) => {
  world(on, { ...STATS, brief: { file: 'PROJECT_BRIEF.md', exists: true } })
  const ui = await scanned($)
  expect((await ui.find({ type: 'Button', text: /Update brief/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('typing a task asks Claude to find the best skill for it', async ($, on) => {
  world(on)
  const sent = prompts(on)
  const ui = await scanned($)
  await ui.input({ key: 'ask', text: '  clean up my tests ' })
  expect(sent[0]).toBe('Use the skill-finder skill to find the best skill for this: clean up my tests')
  await ui.unmount()
})

test('tabs list commands, plugins and apps in plain words', async ($, on) => {
  world(on)
  const ui = await scanned($)
  expect(await ui.find({ type: 'Text', text: /Needs sign-in/ })).toBeUndefined()

  await ui.press({ key: 'tab-commands' })
  expect((await ui.find({ type: 'Text', text: /^Built into Claude Code · 3$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^\/compact$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Clear conversation history/ }))?.text).toBeTruthy() // what it does shows without a press
  expect((await ui.find({ type: 'Text', text: /^Runs only when you type it$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Never used$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Used 7× · last 2 days ago$/ }))?.text).toBeTruthy()
  await ui.input({ key: 'filter', text: 'debug' })
  expect((await ui.find({ type: 'Text', text: /^\/engineering:debug$/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^\/compact$/ })).toBeUndefined()
  await ui.input({ key: 'filter', text: 'zzz' })
  expect((await ui.find({ type: 'Text', text: /Nothing called "zzz"/ }))?.text).toBeTruthy()
  await ui.input({ key: 'filter', text: '' })

  await ui.press({ key: 'tab-plugins' })
  expect((await ui.find({ type: 'Text', text: /^On$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Adds 10 skills · From your Claude account$/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /cc-plugin-telemetry/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /\+ 1 built into Claude Code/ }))?.text).toBeTruthy()

  expect((await ui.find({ type: 'Button', text: /^Apps · 1 to fix$/ }))?.text).toBeTruthy()
  await ui.press({ key: 'tab-apps' })
  expect((await ui.find({ type: 'Text', text: /^Slack$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Needs sign-in$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^To fix, type \/mcp and pick it$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Google Drive$/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /claude-vscode/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /\+ 1 run by Claude Code itself/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('plain-word helpers', () => {
  expect(serviceName('plugin:engineering:google calendar', 'plugin')).toEqual({ label: 'Google Calendar', from: 'engineering plugin', isInternal: false })
  expect(serviceName('claude.ai Google Drive', 'claudeai').label).toBe('Google Drive')
  expect(serviceName('claude-vscode', 'sdk').isInternal).toBe(true)
  expect(load(3000).label).toBe('Light')
  expect(load(7300).label).toBe('Medium')
  expect(load(20000)).toEqual({ label: 'Heavy', tone: 'error', percent: 100 })
  expect(health({ ...STATS, tokens: 7286 } as never).issues[0]).toBe("27 skills you've never used take up 30% of that room, like mobile-native, choreograph")
})

test('/skill-finder-panel off closes the pane and remembers it', async ($, on) => {
  const stored: Record<string, unknown> = {}
  on('store.set', (_, e) => {
    stored[e.key] = e.value
    return { value: undefined }
  })
  const closed: string[] = []
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  await $.command.run({ command: 'skill-finder-panel', args: 'off' } as never) // the kit's input also wants origin fields the engine stamps
  expect(closed).toContain('skill-finder')
  expect(stored.panelPinned).toBe(false)
})

test('suggest understands everyday words', () => {
  const names = (t: string) => suggest(t, COMMANDS).map(c => c.name)
  expect(names('there is a bug in my login')[0]).toBe('engineering:debug')
  expect(names('I want to clean up my code')).toContain('simplify')
  expect(names('write some tests')[0]).toBe('engineering:testing-strategy')
  expect(names('the')).toEqual([])
  expect(names('bake a cake')).toEqual([])
})

test('typing shows matching commands at once, and a press puts one in the chat box', async ($, on) => {
  world(on)
  const copied: string[] = []
  on('prompt.fill', (_, e) => {
    copied.push(e.text)
    return { isFilled: true }
  })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await scanned($)
  expect(await ui.find({ type: 'Text', text: /Click to copy/ })).toBeUndefined()
  await ui.input({ key: 'ask', text: 'fix a bug', kind: 'change' })
  await ui.press({ key: 'hint-engineering:debug' })
  expect(copied).toContain('/engineering:debug ')
  await ui.input({ key: 'ask', text: 'bake a cake', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /No direct match/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('a newer version saved on disk shows an update notice that copies /reload-plugins', async ($, on) => {
  world(on)
  let version = '0.8.0'
  on('fs.read', (_, e) => (String(e.path).endsWith('plugin.json') ? { value: JSON.stringify({ version }) } : undefined as never))
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  const ui = await scanned($)
  expect(await ui.find({ type: 'Text', text: /Update ready/ })).toBeUndefined()
  version = '0.9.0'
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ type: 'Text', text: /Update ready \(v0\.9\.0\)/ }))?.text).toBeTruthy()
  await ui.press({ key: 'reload' })
  expect(copied).toContain('/reload-plugins')
  await ui.unmount()
})

test('recommendation cards say what it does and why it fits, and skip what this session cannot run', async ($, on) => {
  world(on)
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  const ui = await scanned($)
  expect((await ui.find({ type: 'Text', text: /^For Expo$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Build animations in React Native and Expo$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^In your brief$/ }))?.text).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Tidy the code$/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /\/not-here/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Plugin to add$/ }))?.text).toBeTruthy()
  await ui.press({ key: 'use-shipcheck' })
  expect(copied).toContain('/plugin install shipcheck')
  await ui.unmount()
})

test('recommend fills built-in descriptions from the command list', () => {
  const recs = recommend(STATS as never, COMMANDS as never)
  expect(recs.map(r => r.name)).toEqual(['animate-expo', 'simplify', 'shipcheck'])
  expect(recs[1]!.does).toBe(COMMANDS.find(c => c.name === 'simplify')!.description)
  expect(appColor('Slack')).toBe('#4a154b')
  expect(appColor('Some New App')).toBe(appColor('Some New App'))
})

test('a recommendation opens to its full description when its name is pressed', async ($, on) => {
  const long = 'Does one thing well. '.repeat(10).trim()
  world(on, { ...STATS, fits: [['/long-one', long, 'Made for Expo, which this project uses']] })
  const ui = await scanned($)
  expect(await ui.find({ type: 'Text', text: long })).toBeUndefined()
  await ui.press({ key: 'does-long-one' })
  expect((await ui.find({ type: 'Text', text: long }))?.text).toBe(long)
  await ui.unmount()
})

test('one tab shows at a time', async ($, on) => {
  world(on)
  const ui = await scanned($)
  expect(await ui.find({ type: 'Text', text: /^\/compact$/ })).toBeUndefined()
  await ui.press({ key: 'tab-commands' })
  expect((await ui.find({ type: 'Text', text: /^\/compact$/ }))?.text).toBeTruthy()
  await ui.press({ key: 'tab-plugins' })
  expect(await ui.find({ type: 'Text', text: /^\/compact$/ })).toBeUndefined()
  expect((await ui.find({ type: 'Button', text: /Turn off/ }))?.text).toBeTruthy()
  await ui.press({ key: 'tab-home' })
  expect(await ui.find({ type: 'Button', text: /Turn off/ })).toBeUndefined()
  await ui.unmount()
})

test('a plugin switch runs /plugin with its full id, then offers to apply', async ($, on) => {
  world(on)
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  const ui = await scanned($)
  await ui.press({ key: 'tab-plugins' })
  await ui.press({ key: 'switch-engineering' })
  expect(ran).toContain('plugin disable engineering@synced')
  expect((await ui.find({ type: 'Text', text: /Off after apply/ }))?.text).toBeTruthy()
  await ui.press({ key: 'apply-plugins' })
  expect(ran).toContain('reload-plugins')
  await ui.unmount()
})

test('after a reload no plugin switch stays waiting', async ($, on) => {
  world(on)
  on('command.run', () => ({ text: '' }))
  on('session.start', () => ({ cwd: '/' }) as never)
  on('command.register', () => ({ value: { command: 'skill-finder-panel' } }))
  on('store.get', () => ({ value: true }))
  const ui = await scanned($)
  await ui.press({ key: 'tab-plugins' })
  await ui.press({ key: 'switch-engineering' })
  expect((await ui.find({ type: 'Text', text: /Off after apply/ }))?.text).toBeTruthy()
  await $.session.start({ source: 'resume', cwd: '/' } as never) // what /reload-plugins does to a plugin
  expect(await ui.find({ type: 'Text', text: /Off after apply/ })).toBeUndefined()
  await ui.unmount()
})

test('a switch the command refuses falls back to copying it', async ($, on) => {
  world(on)
  on('command.run', () => ({ text: 'Unknown command: plugin' }))
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  const ui = await scanned($)
  await ui.press({ key: 'tab-plugins' })
  await ui.press({ key: 'switch-unslop' })
  expect(copied).toContain('/plugin enable unslop@heydamir')
  expect(await ui.find({ type: 'Text', text: /after apply/ })).toBeUndefined()
  await ui.unmount()
})

test('connected apps show their real logo where the surface draws SVG, and a letter tile in the terminal', async ($, on) => {
  world(on)
  const desk = await scanned($, 'desktop')
  await desk.press({ key: 'tab-apps' })
  expect(await desk.find({ type: 'Svg', alt: 'Slack logo' } as never)).toBeTruthy()
  await desk.unmount()
  const term = await scanned($, 'terminal') // the Apps tab is still showing: the tab is shared state
  expect(await term.find({ type: 'Svg' } as never)).toBeUndefined()
  expect((await term.find({ type: 'Text', text: /^S$/ }))?.text).toBe('S')
  await term.unmount()
  expect(logoSvg('Slack')).toContain('fill="#4a154b"')
  expect(logoSvg('Some New App')).toBeUndefined()
})

test('the floating tip card picks commands from the draft and stays quiet when it should', () => {
  const list = COMMANDS as never
  expect(tipsFor('help me debug this crash', list).map(c => c.name)).toContain('engineering:debug')
  expect(tipsFor('debug', list)).toEqual([]) // too short to guess
  expect(tipsFor('/compact now', list)).toEqual([]) // already a command
  expect(tipsFor('help me debug this crash please', list, 'help me debug')).toEqual([]) // closed for this draft
})

test('the Commands tab filters to never used, and turns skills off after a confirm', async ($, on) => {
  const runs: string[] = []
  on('session.cwd', () => ({ value: '/' }))
  on('command.list', () => ({ value: COMMANDS }))
  on('process.run', (_, e) => {
    const code = e.argv[2] ?? ''
    runs.push(code)
    const out = code.includes('"manual"') ? { done: ['/animate-expo'], skipped: [] } : STATS
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('state.get', { plugin: 'engine', key: 'servers' }, () => ({ value: { value: ENGINE.servers, version: 1 } }))
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: ENGINE.plugins, version: 1 } }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  const ui = await scanned($)
  await ui.press({ key: 'tab-commands' })
  await ui.press({ key: 'show-never' })
  expect((await ui.find({ type: 'Text', text: /^\/animate-expo$/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^\/compact$/ })).toBeUndefined() // built-ins have no use count
  expect(await ui.find({ type: 'Text', text: /^\/review-animations$/ })).toBeUndefined() // already only when typed
  await ui.press({ key: 'off-never' })
  expect(runs.some(r => r.includes('"manual"'))).toBe(false) // the first press only asks
  expect((await ui.find({ type: 'Button', text: /^Yes, turn off 1$/ }))?.text).toBeTruthy()
  await ui.press({ key: 'off-never' })
  expect(runs.find(r => r.includes('"manual"'))).toContain('["manual","off","/animate-expo"]')
  expect(toasts.join(' | ')).toContain('Turned off /animate-expo')
  await ui.press({ key: 'show-manual' })
  expect((await ui.find({ type: 'Button', text: /^Turn on$/ }))?.text).toBeTruthy()
  await ui.unmount()
})

test('the project\'s recommended plugins show first, and picks can be added to the project', async ($, on) => {
  const runs: string[] = []
  const stats = { ...STATS, projectWants: [['shipcheck@claude-plugins-official', false], ['engineering@synced', true]] }
  on('session.cwd', () => ({ value: '/' }))
  on('command.list', () => ({ value: COMMANDS }))
  on('process.run', (_, e) => {
    const code = e.argv[2] ?? ''
    runs.push(code)
    const out = code.includes('"share"') ? { done: true, message: 'Copied /animate-expo into this project.' } : stats
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('state.get', { plugin: 'engine', key: 'servers' }, () => ({ value: { value: ENGINE.servers, version: 1 } }))
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: ENGINE.plugins, version: 1 } }))
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args ?? ''}`)
    return { text: '' }
  })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await scanned($)
  expect((await ui.find({ type: 'Text', text: /^This project recommends$/ }))?.text).toBeTruthy()
  await ui.press({ key: 'install-shipcheck@claude-plugins-official' })
  expect(ran).toContain('plugin install shipcheck@claude-plugins-official')
  await ui.press({ key: 'share-animate-expo' })
  expect(runs.find(r => r.includes('"share"'))).toContain('["share","/animate-expo"]')
  expect(await ui.find({ type: 'Button', key: 'share-simplify' } as never)).toBeUndefined() // built-in: nothing to share
  await ui.unmount()
})

for (const [why, store, opens] of [
  ['the first time ever', {}, true],
  ['when pinned with /skill-finder-panel on', { panelSeen: true, panelPinned: true }, true],
  ['not otherwise', { panelSeen: true, panelPinned: false }, false],
] as const) {
  test(`the panel opens by itself ${why}`, async ($, on) => {
    world(on)
    on('session.start', () => ({ cwd: '/' }) as never)
    on('command.register', () => ({ value: { command: 'skill-finder-panel' } }))
    on('store.get', (_, e) => ({ value: (store as Record<string, unknown>)[e.key] }))
    on('store.set', () => ({ value: undefined }))
    const opened: string[] = []
    on('ui.open', (_, e) => {
      opened.push(e.id)
      return { value: { isPlaced: true } }
    })
    await $.session.start({ source: 'startup', cwd: '/' } as never)
    expect(opened.includes('skill-finder')).toBe(opens)
  })
}
