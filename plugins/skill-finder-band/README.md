# skill-finder-band

A side panel for Claude Code that shows what you have installed and what fits the project you're in. It's written for people who don't know Claude Code's internals.

- **Search box**: type what you want to do ("fix a bug", "clean up docs"). Matching slash commands appear as you type; click one to copy it, or press Find and Claude looks deeper.
- **Your setup**: how many skills, plugins and apps you have, how much they weigh on every chat (Light / Medium / Heavy), and short tags for what could be tidied, with a **Clean up** button.
- **Recommended for this project**: one card per pick, saying what it does and why it fits here. It covers skills you already have and plugins worth adding.
- **Slash commands, Plugins, Connected apps**: lists you open one at a time. Plugins have on/off switches, and apps show whether they need you (for example "Needs sign-in").
- **✎ Write brief**: Claude reads the project and writes `PROJECT_BRIEF.md`, a one-page plain-language summary.

Show or hide it with `/skill-finder-panel`, `/skill-finder-panel on` or `/skill-finder-panel off`. Hiding is remembered.

## Install

Needs Python 3, and the skill-finder skill copied into `~/.claude/skills/skill-finder` (from the `skill-finder` folder of this repo). Then, in Claude Code:

```
/plugin marketplace add kaydee001/skill-finder
/plugin install skill-finder-band@skill-finder
```

App logos come from [Simple Icons](https://simpleicons.org) (CC0 1.0). They are their owners' trademarks, shown only to name each app.
