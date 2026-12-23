---
name: skill-finder
description: Ranks, searches and audits the skills and slash commands already installed for the current project, and writes a plain-language project brief (what it is, requirements, scope). Use when asked which installed skill fits a task, to search them, to trim duplicates and context cost, or to describe this project.
argument-hint: "[brief | search <keywords> | <task in plain English>]"
---

# Skill Finder

The helper script is `scripts/sf.py` in this skill's base directory. It uses only the Python standard library. Run it from the user's project root, because it scans the current directory:

```
python "<base dir>/scripts/sf.py"                  # project + inventory + overlaps + token totals
python "<base dir>/scripts/sf.py" search <kw...>   # name/description word-prefix match
python "<base dir>/scripts/sf.py" catalog <kw...>  # NOT-installed plugins from the local marketplace cache
```

If `python` is missing, try `python3` or `py`.

## Pick the mode from `$ARGUMENTS`

- **Empty**: full report (below).
- **`brief`**: write the project brief. Go to *Project brief*.
- **Starts with `search`**: run `sf.py search <rest>`. Show the hits table, then the top 3 hits with one line each on why they fit. If there are 0 hits, retry with synonyms (for example deploy → release/ship, docs → readme/documentation, test → spec/qa) before you say nothing matched.
- **Anything else**: treat it as a task ("I want to clean up my tests"). Go to *Guess the skill*.

## Full report

Run `sf.py` once. Read the manifests it lists if the frameworks are unclear. Then output exactly these sections, kept short and in tables:

1. **Project**: one line, for example `Next.js 15 + TypeScript web app, Tailwind, Vitest, GitHub Actions`. If the folder is empty or not code, say that.
2. **Recommended for this project**: the top 5–10 installed items, ranked by fit. Columns: `command | scope | why (≤12 words)`. Rank by the stack, frameworks, folders (tests/, .github/, ios/) and what the project is plainly for. Below that, add **Worth installing**: run `sf.py catalog <2–4 stack keywords>`, pick at most 5 that really fit, and prefer `reviewed: yes`. Columns: `plugin | why`. End with the install hint `/plugin install <name>`. Never invent plugin names: only list names the catalog printed. Skip any whose skills already appear in the inventory. If the catalog has no fit, say so.
3. **All available**: the full inventory as `command | kind | scope | description` (trim descriptions to about 80 characters). Group the rows by scope: project, user, plugin, synced.
4. **Optimization tips**:
   - **Not relevant here**: user-scope items that clearly don't fit this stack (for example Swift or React Native skills in a Python API). They still cost listing tokens in every session. Suggest moving them to the projects that use them (`<project>/.claude/skills/`).
   - **Overlaps**: from the script's Overlaps section, plus any pairs you notice that do the same job under different names. For each pair, say which one to keep and why.
   - **Context cost**: the script's total listing tokens and the heaviest descriptions. Point out any description over about 150 tokens that could be cut to 1–2 sentences, and estimate the savings.
   - **Concrete actions**: 3–6 bullets, each one a specific action (a file to move, a plugin to disable or uninstall, a description to shorten).

## Project brief

Writes `PROJECT_BRIEF.md` in the project root: a plain-language page anyone can read to understand the project, even someone who has never coded. It is not `CLAUDE.md`, which loads into every chat and belongs to `/init`, and not `README.md`.

1. If `PROJECT_BRIEF.md` already exists, read it and ask before you replace it. Offer to update it instead, keeping anything the user wrote.
2. Learn the project: run `sf.py`, then read the README, the manifests, the entry points and the folder layout. Read only what you need.
3. Write these sections in this order, short and in plain words. Explain any technical term the first time it appears.

   ```
   # <Project name>
   > One sentence: what this is and who it's for.

   ## What it does        3–6 bullets, from the user's point of view
   ## Who it's for
   ## Requirements        What you need to run it: tools and versions, accounts, environment variable NAMES (never values)
   ## Scope
   ### In scope          What it does today
   ### Out of scope      What it deliberately doesn't do
   ### Not decided yet   Open questions
   ## Tech stack          One line per part: what it is and what it's used for
   ## How to run it       Numbered steps, copy-pasteable commands
   ## Project layout      The 5–10 folders or files that matter, one line each
   ## Recommended Claude Code skills   From the script's fits and suggestions: `command`, then why, in one line
   ```

4. Mark anything you inferred rather than read as *(guessed from the code, please check)*. Leave out home-folder paths, URLs with keys and anything that looks like a secret, because this file may be committed.
5. Tell the user where the file is and which parts are guesses. Ask them to fill in **Who it's for** and **Not decided yet** if you couldn't tell.

## Guess the skill

1. Run `sf.py search` with 2–4 keywords taken from the task.
2. Cross-check against the skills and commands you can already see in this session. That list also includes built-ins the script cannot find, such as `/code-review`, `/simplify`, `/init`, `/security-review` and `/loop`.
3. Answer in this form:
   - **Best fit:** `/command` and one line on why.
   - **Also consider:** up to 2 more, one line each.
   - **If nothing fits:** say so plainly. Then sketch the skill they could create: a name, a one-line description, and 3 bullets on what it would do. Offer to build it with `/anthropic-skills:skill-creator` if that skill is listed.

## Rules

- Make it easy to scan: tables for lists, no paragraphs longer than 2 lines, and no dumping raw script output when a summary will do.
- Token numbers are estimates (characters ÷ 4). Label them with "~".
- "Listing tokens" are loaded in every session. "Body tokens" are loaded only when the skill is invoked. Cleanup advice should target listing tokens.
- Project-scoped plugins installed for other projects are left out on purpose: they don't load here.
- `skill (manual)` means `disable-model-invocation: true`. Only the user can trigger it, and it costs 0 listing tokens, so never flag it as context bloat.
- Plain language: the reader may not know Claude Code. Say "loaded into every chat" rather than "listing tokens", "only runs when you type it" rather than `disable-model-invocation`, and "installed by you / for this project / by a plugin" rather than "scope". Every number says whether it is good or bad, and every problem comes with the action that fixes it.
- Read-only, except `brief`, which writes `PROJECT_BRIEF.md`. Never move, delete or edit the user's skills without asking first.
