# Skill Finder

**Claude Code tells you which skill to use, while you type.**

You've installed skills and plugins, and you've forgotten most of them. Skill Finder remembers them for you. Start typing a message, and a small card above the chat box suggests the commands that fit. Press one and it goes in front of your message.

<!-- Demo GIF: the tip card appearing as you type, a press, the command landing in the chat box. -->

## What it does

- **Tips as you type.** Write "help me debug this crash" and the card offers `/engineering:debug`, with one line on what it does. It stays quiet for short messages and for commands you've already typed, and you can hide it.
- **Picks for this project.** It reads the project (its files, its framework, its project brief) and says which of your skills fit and why: "For Expo", "In your brief".
- **What this project recommends.** If a teammate listed plugins in the project's settings, you see "This project recommends 2 plugins", each with an Install button. **Add to this project** does the reverse: it lists a plugin in the project's `.claude/settings.json`, in Claude Code's own format, or copies one of your skills into the project so you can commit it.
- **Tidy without fear.** See which skills you've never used, and turn them off in one press. A turned-off skill stops loading into every chat but still works when you type it. Each file is backed up first, and **Turn on** puts it back.
- **Everything in plain words.** No jargon. Every number says whether it's good or bad, and every problem comes with its fix ("Needs sign-in. To fix, type /mcp and pick it").
- **A project brief.** The **Write brief** button writes `PROJECT_BRIEF.md`: what the project is, what it needs to run, and what's in and out of scope, readable by someone who has never coded.

## Install

You need Claude Code and Python 3. In Claude Code:

```
/plugin marketplace add kaydee001/skill-finder
/plugin install skill-finder-band@skill-finder
```

That's all: the tip card, the side panel and the skill come in one plugin.

## Use it

| You want to | Do this |
|---|---|
| Get a tip for what you're writing | Just type. The card shows up above the chat box |
| See everything, switch plugins on and off, tidy skills | `/skill-finder-panel` opens the side panel. `/skill-finder-panel on` keeps it open in every chat |
| Find the right skill for a task | `/skill-finder-band:skill-finder I want to clean up my tests` |
| Get a full report on your setup | `/skill-finder-band:skill-finder` |
| Write a project brief | `/skill-finder-band:skill-finder brief` |

Typing `/skill-finder` is enough to find it in the list. The panel's buttons ask for it for you.

The side panel opens by itself only the first time, or when the project recommends something you don't have. Otherwise it stays out of your way. The side panel needs the VS Code extension or the desktop app; the tip card and the skill work everywhere, the terminal included.

## How it compares

Most skill managers are reports you have to remember to run. Skill Finder is there while you work: the tip card while you type, the project's picks when you open a folder. It never changes a skill without you pressing a button, and every change can be undone.

## Privacy

Everything runs on your computer. Skill Finder reads your skills, your plugin list and the project's files, and sends none of it anywhere by itself. Buttons that start with "Ask Claude" send a message in your chat, like any message you type. It never shows the settings of connected apps (keys, tokens, addresses).

## Credits

App logos come from [Simple Icons](https://simpleicons.org) (CC0 1.0). They are their owners' trademarks, shown only to name each app.

MIT licensed.
