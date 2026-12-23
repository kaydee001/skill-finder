export type Stats = {
  project: string
  dir: string
  items: number
  skills: number
  manual: number
  commands: number
  tokens: number
  heaviest: [string, number][]
  overlaps: number
  overlapPairs: string[]
  hasProject: boolean
  /** command, what it does, why it fits here; strongest reason first */
  fits: [string, string, string][]
  fitsCount: number
  offTopic: string[]
  offTopicCount: number
  offTopicTokens: number
  brief: { file: string; exists: boolean }
  /** plugin to add, what it does, why it fits here */
  suggest: [string, string, string][]
  /** plugin name → name@marketplace, for /plugin enable | disable */
  pluginKeys: Record<string, string>
  /** command, short description, scope (user | project | synced | plugin:<name>), only-when-typed, times used, days since last use */
  /** plugins this repo's .claude/settings.json turns on: [name@marketplace, you have it] */
  projectWants?: [string, boolean][]
  /** skills the panel may turn off and on: your own and this project's */
  canSwitch: string[]
  skillList: [string, string, string, boolean, number, number | null][]
  /** Skills you could remove that were never used (account skills left out) */
  neverUsed: string[]
  neverUsedCount: number
  neverUsedTokens: number
  accountNeverUsed: number
  pluginSkills: Record<string, number>
}

export type Panel = { stats: Stats | null; error: string; isScanning: boolean }

/** The panel's tabs. */
export type Tab = 'home' | 'commands' | 'plugins' | 'apps'

/** A slash command as the engine lists it. source: builtin | plugin | user | mcp */
/** Rows opened to their full text, lists showing every row, plugin name → on/off waiting for a reload. */
/** Which commands the Commands tab shows. */
export type Show = 'all' | 'never' | 'manual'

export type View = { expanded: string[]; showAll: string[]; switching: Record<string, boolean> }

export type Cmd = { name: string; description: string; source: string; plugin?: string }

declare module 'claude-code' {
  interface PluginState {
    'skill-finder-band': { panel: Shaped<Panel>; tab: Tab; commands: Cmd[]; typed: string; filter: string; show: Show; draft: string; quietFor: string; newer: string; view: View }
  }
}
