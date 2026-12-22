# Skill Finder
> A helper for Claude Code users that shows which skills and slash commands they have, which ones fit the project they're in, and which ones are just taking up room.

## What it does
- **Lists everything you have installed**: skills, slash commands, plugins and connected services, in plain words, with where each one came from.
- **Recommends what fits this project**, from what you already have and from plugins worth adding.
- **Guesses the right command** from a sentence like "I want to fix a bug" and suggests matches as you type.
- **Finds clutter**: skills you've never used, ones that do the same job, and ones that don't fit this project. Each skill's description is loaded into every chat, which uses up part of Claude's memory, so clutter has a real cost.
- **Writes this file** (`PROJECT_BRIEF.md`) so anyone can understand a project at a glance.
- **Side panel**: keeps all of this visible next to the chat. You can hide it and bring it back whenever you like.

## Who it's for
People using Claude Code who have collected a lot of skills and plugins and lost track of them, including people with no technical background. *(guessed from the code, please check)*

## Requirements
- **Claude Code** (the terminal app, desktop app or VS Code extension). The side panel needs a recent version that supports plugin panels, such as 2.1.353.
- **Python 3** installed as `python`, `python3` or `py`. Only the parts that come with Python are used, so there's nothing extra to install.
- No accounts, no API keys, no environment variables.

## Scope
### In scope
- Reading your installed skills, commands, plugins and services, and how often you've used each skill.
- Recommendations based on the project's files (for example `package.json`, which lists what a JavaScript project uses).
- Plugin suggestions taken from the plugin catalog Claude Code already keeps on your computer. Nothing is downloaded.
- Writing `PROJECT_BRIEF.md`.

### Out of scope
- Changing, moving or deleting your skills on its own. Cleanup only happens after you say yes.
- Installing plugins for you. It shows the command to type instead.
- Showing secret settings of connected services (keys, tokens, addresses).

### Not decided yet
- Whether to share it publicly through a GitHub plugin marketplace.
- Whether the panel should offer one-click cleanup instead of asking Claude in the chat.

## Tech stack
- **Python**: the scanning script (`sf.py`) that finds skills, works out the project type, adds up how much room each skill takes and searches the catalog.
- **TypeScript (TSX)**: the side panel, written as a Claude Code plugin.
- **Markdown**: the skill's instructions for Claude (`SKILL.md`).

## How to run it
1. Install the skill: copy the `skill-finder` folder into your personal skills folder (`.claude/skills/` in your home folder).
2. Add the panel: in Claude Code, type
   ```
   /plugin marketplace add <path to this folder>
   /plugin install skill-finder-band@skillsfinder-local
   ```
3. Open a new chat. The panel appears on the side. Type `/skill-finder-panel off` or `/skill-finder-panel on` to hide it or show it again.
4. Type `/skill-finder` for the full report, `/skill-finder brief` to write this file, or `/skill-finder <what you want to do>` to find a matching command.
5. Optional check that the script works:
   ```
   python skill-finder/scripts/sf.py selftest
   ```

## Project layout
- `skill-finder/SKILL.md`: the instructions Claude follows for `/skill-finder`.
- `skill-finder/scripts/sf.py`: the scanning script; also feeds the panel its numbers.
- `plugins/skill-finder-band/hooks/register.tsx`: the side panel: what it shows and what its buttons do.
- `plugins/skill-finder-band/tests/band.test.tsx`: automatic checks for the panel. Run them with `claude plugin test plugins/skill-finder-band`.
- `plugins/skill-finder-band/types/index.d.ts`: describes the data the panel stores.
- `plugins/skill-finder-band/.claude-plugin/plugin.json`: the panel plugin's name and version.
- `.claude-plugin/marketplace.json`: lets Claude Code install the panel straight from this folder.

## Recommended Claude Code skills
- `/plugin-authoring`: building and fixing the side panel plugin.
- `/anthropic-skills:skill-creator`: improving `SKILL.md` and testing whether Claude picks it at the right moments.
- `/ponytail:ponytail-review`: a plain-English check of each change before you keep it.
- `/simplify`: tidying `sf.py` and the panel code once a feature works.
