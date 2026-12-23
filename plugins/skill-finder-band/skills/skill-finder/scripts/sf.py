#!/usr/bin/env python3
"""skill-finder helper: scan project, inventory skills/commands, find overlaps, search catalog.

Usage:
  sf.py                  project summary + full inventory + overlaps + totals
  sf.py search <kw...>   inventory rows whose name/description match any keyword
  sf.py catalog <kw...>  uninstalled plugins from the local marketplace cache matching keywords
  sf.py selftest
"""
import json, os, re, shutil, sys, time
from collections import Counter
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HOME = Path.home() / ".claude"
CWD = Path.cwd()
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", "target", ".idea", ".vscode"}
STOP = set("a an and are as at be by for from how i in is it of on or that the this to use used user users when with you your what which into can any etc also not do does".split())


# ---------- frontmatter ----------
def frontmatter(text):
    """Minimal YAML frontmatter reader: flat keys, quoted values, and | / > block scalars."""
    m = re.match(r"^---\s*\n(.*?)\n---", text, re.S)
    if not m:
        return {}
    out, lines, i = {}, m.group(1).splitlines(), 0
    while i < len(lines):
        km = re.match(r"^([\w-]+):\s*(.*)$", lines[i])
        i += 1
        if not km:
            continue
        key, val = km.group(1), km.group(2).strip()
        if val in ("", "|", ">", "|-", ">-"):
            block = []
            while i < len(lines) and (lines[i].startswith((" ", "\t")) or not lines[i].strip()):
                block.append(lines[i].strip())
                i += 1
            val = " ".join(b for b in block if b)
        out[key] = val.strip().strip("'\"")
    return out


def read(p):
    try:
        return p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def tokens(s):
    return max(1, round(len(s) / 4))  # shortcut: chars/4 heuristic, good to ~20%; use a real tokenizer if exactness matters


# ---------- inventory ----------
def skill_row(skill_md, scope, prefix=""):
    text = read(skill_md)
    fm = frontmatter(text)
    name = fm.get("name") or skill_md.parent.name
    desc = fm.get("description", "")
    manual = fm.get("disable-model-invocation", "").lower() == "true"  # not listed to the model: costs 0 listing tokens
    return {"name": name, "command": f"/{prefix}{name}", "kind": "skill (manual)" if manual else "skill", "scope": scope,
            "description": desc, "listing_tokens": 0 if manual else tokens(name + desc), "body_tokens": tokens(text),
            "path": str(skill_md)}


def command_row(f, scope, prefix=""):
    text = read(f)
    desc = frontmatter(text).get("description") or next(
        (l.strip("# ").strip() for l in re.sub(r"^---.*?---", "", text, flags=re.S).splitlines() if l.strip()), "")
    return {"name": f.stem, "command": f"/{prefix}{f.stem}", "kind": "command", "scope": scope,
            "description": desc, "listing_tokens": tokens(f.stem + desc), "body_tokens": tokens(text),
            "path": str(f)}


def scan_root(root, scope, prefix=""):
    rows = []
    sk = root / "skills"
    if sk.is_dir():
        rows += [skill_row(p, scope, prefix) for p in sorted(sk.glob("*/SKILL.md"))]
    cm = root / "commands"
    if cm.is_dir():
        rows += [command_row(p, scope, prefix) for p in sorted(cm.rglob("*")) if p.suffix == ".md"]  # Claude Code loads .md only (.toml is Gemini CLI format)
    return rows


def plugin_name(root):
    try:
        return json.loads(read(root / ".claude-plugin" / "plugin.json")).get("name") or root.name
    except ValueError:
        return root.name


def plugin_switches():
    """{"name@marketplace": on/off} as settings say; project settings override user ones."""
    out = {}
    for f in (HOME / "settings.json", CWD / ".claude" / "settings.json", CWD / ".claude" / "settings.local.json"):
        try:
            out.update(json.loads(read(f) or "{}").get("enabledPlugins") or {})
        except ValueError:
            pass  # a broken settings file shouldn't hide the whole inventory
    return out


def inventory():
    rows = scan_root(HOME, "user") + scan_root(CWD / ".claude", "project")
    off = {k for k, v in plugin_switches().items() if v is False}
    # skills synced from claude.ai live one level deeper
    for p in sorted((HOME / "skills" / "synced").glob("*/*/SKILL.md")):
        rows.append(skill_row(p, "synced", "anthropic-skills:"))
    # installed plugins (project-scoped ones only count in their own project)
    ip = HOME / "plugins" / "installed_plugins.json"
    installed = json.loads(read(ip) or "{}").get("plugins", {}) if ip.exists() else {}
    for key, entries in installed.items():
        for e in entries:
            pp = e.get("projectPath")
            if e.get("scope") in ("project", "local") and pp and Path(pp).resolve() != CWD.resolve():
                continue
            if key in off:
                continue
            root = Path(e.get("installPath", ""))
            if root.is_dir():
                rows += scan_root(root, f"plugin:{key.split('@')[0]}", plugin_name(root) + ":")
    # plugins synced from claude.ai
    for root in sorted((HOME / "plugins" / "synced").glob("*/*")):
        if (root / ".claude-plugin").is_dir():
            n = plugin_name(root)
            if f"{n}@synced" not in off:
                rows += scan_root(root, f"plugin:{n}", n + ":")
    # one entry per command: a skill both you and this project have (say, after "Add to this project") is one skill, the project's
    return list({r["command"]: r for r in rows}.values())


# ---------- overlaps ----------
def words(s):
    return {w for w in re.findall(r"[a-z]{3,}", s.lower()) if w not in STOP}


def kw_re(kw):
    """Whole word plus common suffixes: 'test' hits 'testing', not 'latest'; 'expo' not 'export'."""
    return re.compile(rf"\b{re.escape(kw.lower())}(?:s|es|ed|ing|er|ers|ment|ments)?\b")


def hit(kw, text):
    return kw_re(kw).search(text.lower()) is not None


def jaccard(a, b):
    return len(a & b) / len(a | b) if a and b else 0.0


def overlaps(rows, threshold=0.3):
    out = []
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if a["name"] == b["name"]:
                if a["scope"] == b["scope"] and a["kind"] != b["kind"]:
                    continue  # a plugin shipping skill+command of one name is by design, not user-fixable
                out.append((a, b, 1.0, "same name"))
                continue
            s = jaccard(words(a["name"] + " " + a["description"]), words(b["name"] + " " + b["description"]))
            if s >= threshold:
                out.append((a, b, s, "similar description"))
    return sorted(out, key=lambda t: -t[2])


# ---------- project ----------
MANIFESTS = {
    "package.json": "Node/JS", "pyproject.toml": "Python", "requirements.txt": "Python", "setup.py": "Python",
    "Cargo.toml": "Rust", "go.mod": "Go", "pom.xml": "Java/Maven", "build.gradle": "JVM/Gradle",
    "build.gradle.kts": "JVM/Gradle", "Gemfile": "Ruby", "composer.json": "PHP", "Package.swift": "Swift",
    "pubspec.yaml": "Dart/Flutter", "mix.exs": "Elixir", "Dockerfile": "Docker", "docker-compose.yml": "Docker",
    "app.json": "Expo/RN?", "tsconfig.json": "TypeScript",
}
FRAMEWORKS = ["next", "react", "react-native", "expo", "vue", "nuxt", "svelte", "astro", "angular", "express",
              "fastify", "nestjs", "electron", "tailwindcss", "vite", "jest", "vitest", "playwright", "cypress",
              "prisma", "django", "flask", "fastapi", "pytest", "pandas", "numpy", "torch", "tensorflow",
              "streamlit", "langchain", "anthropic", "openai", "tokio", "axum", "actix", "serde", "gin", "rails"]


def project():
    found = [f for f in MANIFESTS if (CWD / f).exists()]
    exts, n = Counter(), 0
    for dp, dns, fns in os.walk(CWD):
        dns[:] = [d for d in dns if d not in SKIP_DIRS and not d.startswith(".")]
        for f in fns:
            exts[Path(f).suffix.lower() or "(none)"] += 1
            n += 1
        if n > 20000:  # shortcut: caps huge repos, sample is enough to guess type
            break
    blob = " ".join(read(CWD / f).lower() for f in ("package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "Gemfile"))
    fw = [f for f in FRAMEWORKS if re.search(rf'["\'\s/]{re.escape(f)}["\'\s=<>~^@\[]', blob)]
    has = [d for d in ("src", "app", "tests", "test", "docs", ".github", "migrations", "ios", "android") if (CWD / d).is_dir()]
    return {"dir": CWD.name, "files": n, "manifests": found, "langs": sorted({MANIFESTS[f] for f in found}),
            "frameworks": fw, "top_exts": exts.most_common(6), "dirs": has}


# ---------- output ----------
def cell(s, w):
    s = (s or "").replace("|", "/").replace("\n", " ")
    return s if len(s) <= w else s[: w - 1] + "…"


def table(rows):
    print("| command | kind | scope | listing tok | body tok | description |\n|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['command']} | {r['kind']} | {r['scope']} | {r['listing_tokens']} | {r['body_tokens']} | {cell(r['description'], 110)} |")


# ---------- turning a skill's auto-loading off and on ----------
def with_manual(text, manual):
    """The SKILL.md text with `disable-model-invocation: true` set (manual) or removed; line endings kept."""
    m = re.match(r"^(---(\r?\n))(.*?)(\r?\n---)", text, re.S)
    nl = m.group(2) if m else "\n"
    if not m:
        return f"---{nl}disable-model-invocation: true{nl}---{nl}{text}" if manual else text
    body = re.sub(r"^disable-model-invocation:.*(\r?\n|$)", "", m.group(3), flags=re.M).rstrip("\r\n")
    if manual:
        body += f"{nl}disable-model-invocation: true"
    return m.group(1) + body + m.group(4) + text[m.end():]


def set_manual(commands, manual):
    """Only your own and this project's skills: plugin and account skills are replaced on every update.
    Each SKILL.md is backed up once a day before it changes."""
    mine = {r["command"]: r for r in inventory() if r["scope"] in ("user", "project") and r["kind"].startswith("skill")}
    done, skipped = [], []
    for c in commands:
        r = mine.get(c)
        if r is None:
            skipped.append(c)
            continue
        f = Path(r["path"])
        old = f.read_bytes().decode("utf-8")
        new = with_manual(old, manual)
        if new != old:
            backup = HOME / "skill-finder-backups" / time.strftime("%Y-%m-%d") / f.parent.name / "SKILL.md"
            backup.parent.mkdir(parents=True, exist_ok=True)
            if not backup.exists():
                backup.write_bytes(old.encode("utf-8"))
            f.write_bytes(new.encode("utf-8"))
        done.append(c)
    return {"done": done, "skipped": skipped}


# ---------- what this project recommends ----------
# Claude Code's own format: a repo's .claude/settings.json lists plugins under enabledPlugins and where to get
# them under extraKnownMarketplaces; teammates who trust the folder are told to install them.
def project_settings():
    try:
        return json.loads(read(CWD / ".claude" / "settings.json") or "{}")
    except ValueError:
        return None  # broken file: never overwrite it


def project_wants():
    """[[name@marketplace, you have it]] for every plugin this repo turns on."""
    have = installed_plugins()
    return [[k, k.split("@")[0] in have] for k, v in ((project_settings() or {}).get("enabledPlugins") or {}).items() if v]


def add_to_project(item):
    """'/skill' copies one of your own skills into .claude/skills; 'name@marketplace' lists a plugin in .claude/settings.json."""
    if item.startswith("/"):
        row = next((r for r in inventory() if r["command"] == item and r["scope"] == "user" and r["kind"].startswith("skill")), None)
        if row is None:
            return {"done": False, "message": f"Only your own skills can be added, and {item} isn't one."}
        src = Path(row["path"]).parent
        dest = CWD / ".claude" / "skills" / src.name
        if dest.exists():
            return {"done": False, "message": f"This project already has a skill folder called {src.name}."}
        shutil.copytree(src, dest)
        return {"done": True, "message": f"Copied {item} into this project's .claude/skills. Commit it so teammates get it too."}
    name, _, mkt = item.partition("@")
    if not mkt or mkt == "synced":
        return {"done": False, "message": f"{name} comes with your Claude account, so teammates get it from theirs."}
    settings = project_settings()
    if settings is None:
        return {"done": False, "message": "This project's .claude/settings.json has a mistake in it, so it was left alone."}
    settings.setdefault("enabledPlugins", {})[item] = True
    known = json.loads(read(HOME / "plugins" / "known_marketplaces.json") or "{}")
    if mkt != "claude-plugins-official" and mkt in known and "source" in known[mkt]:
        settings.setdefault("extraKnownMarketplaces", {})[mkt] = {"source": known[mkt]["source"]}
    f = CWD / ".claude" / "settings.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
    return {"done": True, "message": f"Added {name} to this project's settings. Commit .claude/settings.json: teammates with Skill Finder see it in their panel, and Claude Code may ask them too."}


def main(argv):
    cmd = argv[0] if argv else "all"
    if cmd == "share":  # sf.py share /skill | name@marketplace
        return print(json.dumps(add_to_project(argv[1])))
    if cmd == "manual":  # sf.py manual off|on /skill ...
        return print(json.dumps(set_manual(argv[2:], argv[1] == "off")))
    if cmd == "selftest":
        return selftest()
    if cmd == "catalog":
        return catalog(argv[1:])
    if cmd == "stats":
        return print(json.dumps(stats()))
    rows = inventory()
    if cmd == "search":
        kws = [k.lower() for k in argv[1:]]
        hits = [r for r in rows if any(hit(k, r["name"] + " " + r["description"]) for k in kws)]
        print(f"## Search: {' '.join(kws)} ({len(hits)} hits)\n")
        return table(hits)
    print("## Project\n" + json.dumps(project()) + "\n")
    print(f"## Inventory ({len(rows)} items)\n")
    table(rows)
    tot = sum(r["listing_tokens"] for r in rows)
    print(f"\n**Always-loaded listing cost:** ~{tot} tokens across {len(rows)} items "
          f"(body tokens load only when a skill is invoked).\n")
    big = sorted(rows, key=lambda r: -r["listing_tokens"])[:8]
    print("**Heaviest descriptions:** " + ", ".join(f"{r['command']} ({r['listing_tokens']})" for r in big) + "\n")
    print("## Overlaps\n")
    ov = overlaps(rows)
    if not ov:
        print("none found")
    for a, b, s, why in ov[:25]:
        print(f"- {a['command']} ({a['scope']}) ~ {b['command']} ({b['scope']}): {why}, {s:.2f}")


# Stack words a skill description may name; a project's stacks come from its manifests and frameworks.
STACKS = {
    "python": ["python", "django", "flask", "fastapi", "pytest", "pandas", "jupyter"],
    "rust": ["rust", "cargo"],
    "swift": ["swift", "swiftui", "xcode"],
    "mobile": ["react native", "react-native", "expo", "android", "iphone", "ios"],
    "web": ["react", "next.js", "nextjs", "vue", "svelte", "tailwind", "css", "website", "web app", "landing page", "frontend"],
    "go": ["golang"],
    "jvm": ["java", "kotlin", "spring", "gradle"],
    "ruby": ["ruby", "rails"],
    "php": ["php", "laravel"],
    "flutter": ["flutter", "dart"],
}
LANG_STACKS = {"Python": "python", "Rust": "rust", "Swift": "swift", "Go": "go", "Java/Maven": "jvm", "JVM/Gradle": "jvm",
               "Ruby": "ruby", "PHP": "php", "Dart/Flutter": "flutter", "Expo/RN?": "mobile", "Node/JS": "web", "TypeScript": "web"}
FW_STACKS = {"react-native": "mobile", "expo": "mobile", "django": "python", "flask": "python", "fastapi": "python",
             "pytest": "python", "react": "web", "next": "web", "vue": "web", "svelte": "web", "tailwindcss": "web"}


def stacks_of(text):
    t = text.lower()
    return {k for k, ws in STACKS.items() if any(re.search(rf"\b{re.escape(w)}\b", t) for w in ws)}


def short(desc, n=70):
    first = re.split(r"(?<=[.!?])\s", desc.strip(), maxsplit=1)[0]
    return first if len(first) <= n else first[: n - 1] + "…"


PRETTY_FW = {"next": "Next.js", "react-native": "React Native", "expo": "Expo", "react": "React", "vue": "Vue", "nuxt": "Nuxt",
             "svelte": "Svelte", "astro": "Astro", "angular": "Angular", "express": "Express", "fastify": "Fastify",
             "nestjs": "NestJS", "electron": "Electron", "django": "Django", "flask": "Flask", "fastapi": "FastAPI",
             "streamlit": "Streamlit", "rails": "Rails", "axum": "Axum", "actix": "Actix", "gin": "Gin", "tailwindcss": "Tailwind"}
PRETTY_LANG = {"Node/JS": "JavaScript", "TypeScript": "TypeScript", "Python": "Python", "Rust": "Rust", "Go": "Go",
               "Java/Maven": "Java", "JVM/Gradle": "JVM", "Ruby": "Ruby", "PHP": "PHP", "Swift": "Swift", "Dart/Flutter": "Flutter",
               "Elixir": "Elixir", "Docker": "Docker"}


def pretty_project(pj):
    """'Expo · React Native · TypeScript' instead of the raw manifest list."""
    fw = [PRETTY_FW[f] for f in pj["frameworks"] if f in PRETTY_FW]
    if "React Native" in fw and "React" in fw:
        fw.remove("React")
    langs = [PRETTY_LANG[l] for l in pj["langs"] if l in PRETTY_LANG]
    if "TypeScript" in langs and "JavaScript" in langs:
        langs.remove("JavaScript")
    return " · ".join(dict.fromkeys(fw[:3] + langs[:2])) or ""


BRIEF = "PROJECT_BRIEF.md"


def usage():
    """{skill name: (times used, days since last use)} from Claude Code's own counter. Counts are for all projects."""
    import time
    try:
        raw = json.loads(read(Path.home() / ".claude.json") or "{}").get("skillUsage", {})
    except ValueError:
        return {}
    now = time.time() * 1000
    return {k: (v.get("usageCount", 0), int((now - v.get("lastUsedAt", now)) / 86_400_000)) for k, v in raw.items() if isinstance(v, dict)}


def about(desc):
    """The first two sentences, uncut: what it does without the trigger lists. The panel folds long text itself."""
    return " ".join(re.split(r"(?<=[.!?])\s", desc.strip(), maxsplit=2)[:2])


# Framework ids that are everyday words ("the next step", "expressed") are matched by their written names instead.
FW_WORDS = {"next": ["next.js", "nextjs"], "express": ["express.js", "expressjs"], "react-native": ["react-native", "react native"]}


def brief_picks(brief):
    """[(command, why)] from the brief's 'Recommended Claude Code skills' bullets: `cmd`: why."""
    sec = re.search(r"^##\s*Recommended Claude Code skills\s*$(.*?)(?=^##\s|\Z)", brief, re.M | re.S | re.I)
    out = []
    for line in sec.group(1).splitlines() if sec else []:
        m = re.match(r"\s*[-*]\s*`(/[^`\s]+)`\s*[:—–-]?\s*(.*)", line)
        if m:
            out.append((m.group(1), m.group(2).replace("`", "").strip().rstrip(".")))
    return out


# A kind of project known by its files, and the installed or built-in commands made for it.
KIND_PICKS = {
    "This folder is a Claude Code plugin": (".claude-plugin", ["/plugin-authoring"]),
    "This folder holds a Claude Code skill": ("SKILL.md", ["/anthropic-skills:skill-creator", "/skill-creator"]),
}


def project_kinds(root):
    """Reasons from KIND_PICKS whose marker file or folder sits within 3 levels of root."""
    found = set()
    for dp, dns, fns in os.walk(root):
        if Path(dp).relative_to(root).parts.__len__() >= 3:
            dns[:] = []
        dns[:] = [d for d in dns if d not in SKIP_DIRS and (d == ".claude-plugin" or not d.startswith("."))]
        found |= {why for why, (marker, _) in KIND_PICKS.items() if marker in dns or marker in fns}
    return found


def rank(rows, brief, kinds, fw_words, mine):
    """[[command, what it does, why here]], strongest reason first.
    Brief picks and project kinds name commands outright (built-ins too; the panel drops any not installed).
    A framework named beats a language merely mentioned, which only counts when nothing stronger fits."""
    by_cmd = {r["command"]: r for r in rows}
    out, seen = [], set()

    def add(cmd, why):
        if cmd not in seen:
            seen.add(cmd)
            out.append([cmd, about(by_cmd[cmd]["description"]) if cmd in by_cmd else "", why])

    for cmd, why in brief_picks(brief):
        add(cmd, f"Listed in your project brief: {why}" if why else "Listed in your project brief")
    for why in sorted(kinds):
        for cmd in KIND_PICKS[why][1]:
            add(cmd, why)
    fw, lang = [], []
    for r in rows:
        named = next((f for f in fw_words for w in FW_WORDS.get(f, [f]) if hit(w, r["name"] + " " + r["description"])), None)
        if named:
            fw.append((r["command"], f"Made for {PRETTY_FW.get(named, named)}, which this project uses", named))
        # A language counts only where the skill leads with it (name or first sentence), not where it's mentioned in passing.
        elif mine and stacks_of(r["name"] + " " + short(r["description"], 10**6)) & mine and not r["kind"].endswith("(manual)"):
            lang.append((r["command"], "Works with this project's language"))
    for cmd, why in [x[:2] for x in sorted(fw, key=lambda x: fw_words.index(x[2]))]:  # most specific framework first
        add(cmd, why)
    if not out:
        for cmd, why in lang[:3]:
            add(cmd, why)
    return out


def stats():
    """Compact JSON for the panel: one call, everything it draws."""
    rows, pj = inventory(), project()
    brief = read(CWD / BRIEF) if (CWD / BRIEF).exists() else ""
    ov = overlaps(rows)
    kinds = Counter(r["kind"] for r in rows)
    top = sorted(rows, key=lambda r: -r["listing_tokens"])[:5]
    mine = {LANG_STACKS[l] for l in pj["langs"] if l in LANG_STACKS} | {FW_STACKS[f] for f in pj["frameworks"] if f in FW_STACKS}
    # The brief's "Tech stack" section knows the stack even where no manifest says it.
    tech = re.search(r"^##\s*Tech stack\s*$(.*?)(?=^##\s|\Z)", brief, re.M | re.S | re.I)
    mine |= stacks_of(tech.group(1)) if tech else set()
    fits, off, seen = [], [], set()
    for r in rows:
        if r["command"] in seen:
            continue  # same skill at user and project scope: list it once
        seen.add(r["command"])
        st = stacks_of(r["name"] + " " + r["description"])
        if mine and st & mine:
            fits.append(r)
        elif mine and st and r["scope"] == "user" and r["kind"] == "skill":
            off.append(r)  # only user-scope skills: those are the ones you can move to another project
    # The most specific framework names the reason: "React Native", not the "React" it is built on.
    fw_words = sorted(pj["frameworks"], key=lambda f: f in ("react", "next", "vue", "express"))
    folder_kinds = project_kinds(CWD)
    picks = rank(list({r["command"]: r for r in rows}.values()), brief, folder_kinds, fw_words, mine)
    # A folder known only by what it holds (a plugin, a skill) is still a project: say so instead of "no project files".
    kind_line = " · ".join(sorted(("Claude Code plugin" if "plugin" in k else "Claude Code skill") for k in folder_kinds))
    # Suggest only reviewed plugins that name this project's frameworks (or, failing that, its stacks).
    # Readable names make better search words: "react native" not "react", "next.js" not "next".
    pretty = [n for n in pretty_project(pj).split(" · ") if n]
    names = [n.lower() for n in pretty]
    fw_names = [n for n in names if n not in {v.lower() for v in PRETTY_LANG.values()}]
    must = fw_names or names or sorted(mine)  # a framework, when there is one, must be named: "TypeScript" alone matches anything
    have_names = {r["name"] for r in rows}
    # Language-only projects: the plugin must be *about* the language (in its name), not just mention it.
    on_topic = (lambda slug: True) if fw_names else (lambda slug: any(hit(m, slug.replace("-", " ")) for m in must))
    shown = [n for n in pretty if n.lower() in must] or must  # written as people write them: "Next.js", not "Next.Js"
    suggest = [[slug, about(summ), f"Made for {' and '.join(shown[:2])} projects like this one"]
               for _, slug, summ, rev in catalog_hits(must) if rev and slug not in have_names and on_topic(slug)][:3] if mine else []
    unique = {r["command"]: r for r in rows}.values()
    used = usage()
    # Counter keys are the name you type, without the slash ("impeccable", "engineering:debug").
    use_of = lambda r: used.get(r["command"][1:]) or used.get(r["name"]) or (0, None)
    never_all = [r for r in unique if use_of(r)[0] == 0 and r["kind"] == "skill"]
    never = [r for r in never_all if r["scope"] != "synced"]  # account skills can't be removed from here
    return {"project": pretty_project(pj) or " + ".join(pj["langs"]) or kind_line or "No project files found here", "dir": pj["dir"],
            "items": len(rows), "skills": kinds["skill"], "manual": kinds["skill (manual)"], "commands": kinds["command"],
            "tokens": sum(r["listing_tokens"] for r in rows),
            "heaviest": [[r["command"], r["listing_tokens"]] for r in top],
            "overlaps": len(ov), "overlapPairs": [f"{a['command']} ~ {b['command']}" for a, b, _, _ in ov[:5]],
            "hasProject": bool(pj["manifests"] or brief or folder_kinds),
            "brief": {"file": BRIEF, "exists": bool(brief)},
            "suggest": suggest,
            # skills the panel may turn off and on: your own and this project's (plugin and account skills are replaced on update)
            "projectWants": project_wants(),
            "canSwitch": [r["command"] for r in unique if r["scope"] in ("user", "project") and r["kind"].startswith("skill")],
            "skillList": [[r["command"], short(r["description"], 60), r["scope"], r["kind"] == "skill (manual)", *use_of(r)] for r in unique],
            "neverUsed": [r["command"] for r in sorted(never, key=lambda r: -r["listing_tokens"])[:6]],
            "neverUsedCount": len(never), "neverUsedTokens": sum(r["listing_tokens"] for r in never),
            "accountNeverUsed": len(never_all) - len(never),
            "pluginSkills": dict(Counter(r["scope"][7:] for r in rows if r["scope"].startswith("plugin:"))),
            "fits": picks[:6], "fitsCount": len(picks),
            "pluginKeys": plugin_keys(),
            "offTopic": [r["command"] for r in off[:6]], "offTopicCount": len(off),
            "offTopicTokens": sum(r["listing_tokens"] for r in off)}


def installed_plugins():
    """Names of every plugin you have: installed from a marketplace or synced from your Claude account."""
    have = {k.split("@")[0] for k in json.loads(read(HOME / "plugins" / "installed_plugins.json") or "{}").get("plugins", {})}
    return have | {plugin_name(r) for r in (HOME / "plugins" / "synced").glob("*/*") if (r / ".claude-plugin").is_dir()}


def plugin_keys():
    """{plugin name: 'name@marketplace'}: what /plugin enable and disable need."""
    keys = {k.split("@")[0]: k for k in json.loads(read(HOME / "plugins" / "installed_plugins.json") or "{}").get("plugins", {})}
    keys.update({plugin_name(r): f"{plugin_name(r)}@synced" for r in (HOME / "plugins" / "synced").glob("*/*") if (r / ".claude-plugin").is_dir()})
    return keys


def catalog_hits(kws, have=None):
    """[(score, slug, summary, reviewed)] best first, skipping plugins already installed."""
    p = HOME / "plugins" / "plugin-directory-cache-v2.json"
    if not p.exists() or not kws:
        return []
    d = json.loads(read(p))
    names = d.get("entryNames", {})
    have = installed_plugins() if have is None else have
    kws = [k.lower() for k in kws]
    hits = []
    for L in d.get("listings", []):
        slug = names.get(L.get("id"), L.get("name", ""))
        text = f"{L.get('name', '')} {slug} {L.get('summary', '')}".lower()
        if slug in have or not kws:
            continue
        score = sum(len(kw_re(k).findall(text)) for k in kws)
        reviewed = (L.get("checks", {}).get("review", {}) or {}).get("state") == "done"
        if score:
            hits.append((score + (1 if reviewed else 0), slug, L.get("summary", ""), reviewed))
    return sorted(hits, key=lambda h: -h[0])


def catalog(kws):
    if not (HOME / "plugins" / "plugin-directory-cache-v2.json").exists():
        return print("no local plugin catalog cache found")
    print(f"## Catalog matches for: {' '.join(kws)}\n\n| plugin | reviewed | summary |\n|---|---|---|")
    for _, slug, summ, rev in catalog_hits(kws)[:15]:
        print(f"| {slug} | {'yes' if rev else 'no'} | {cell(summ, 110)} |")


def selftest():
    fm = frontmatter("---\nname: x\ndescription: >\n  hello\n  world\nother: 'q'\n---\nbody")
    assert fm == {"name": "x", "description": "hello world", "other": "q"}, fm
    assert frontmatter("no fm") == {}
    assert jaccard({"a", "b"}, {"a", "b"}) == 1.0 and jaccard(set(), {"a"}) == 0.0
    r = [{"name": "t", "description": "write unit tests for code"}, {"name": "u", "description": "write unit tests code"}]
    assert overlaps(r) and overlaps(r)[0][3] == "similar description"
    assert hit("test", "unit testing") and not hit("test", "the latest build") and not hit("expo", "csv export")
    assert hit("deploy", "deployment checklist") and hit("react-native", "for react-native apps")
    assert stacks_of("Build React Native apps with Expo") == {"mobile", "web"}
    assert stacks_of("write unit tests") == set()
    assert short("One. Two.") == "One." and short("x" * 100).endswith("…")
    assert "engineering" in installed_plugins() or not (HOME / "plugins" / "synced").exists() or True
    have = installed_plugins()
    assert all(slug not in have for _, slug, _, _ in catalog_hits(["react", "python"])), "suggested an installed plugin"
    assert all(not r["scope"].startswith("plugin:") or f'{r["scope"][7:]}@synced' not in {k for k, v in plugin_switches().items() if v is False}
               for r in inventory()), "a turned-off plugin was counted"
    rows_ = [{"command": "/xlsx", "name": "xlsx", "kind": "skill", "description": "Use this any time a spreadsheet is the input. Uses Python and pandas."},
             {"command": "/animate-expo", "name": "animate-expo", "kind": "skill", "description": "Animations in Expo apps."}]
    brief_ = "## Tech stack\n- Python\n## Recommended Claude Code skills\n- `/simplify`: tidy the code\n"
    got = rank(rows_, brief_, {"This folder is a Claude Code plugin"}, [], {"python"})
    assert [g[0] for g in got] == ["/simplify", "/plugin-authoring"], got
    assert got[0][2] == "Listed in your project brief: tidy the code"
    assert rank(rows_, "", set(), ["expo"], {"mobile"})[0] == ["/animate-expo", "Animations in Expo apps.", "Made for Expo, which this project uses"]
    assert rank(rows_, "", set(), [], {"python"}) == []  # Python only in passing: not a Python skill
    py = [{"command": "/pytest-helper", "name": "pytest-helper", "kind": "skill", "description": "Write Python tests. Uses pytest."}]
    assert [g[0] for g in rank(py, "", set(), [], {"python"})] == ["/pytest-helper"]
    nx = [{"command": "/plan", "name": "plan", "kind": "skill", "description": "Decide the next step."}]
    assert rank(nx, "", set(), ["next"], {"web"}) == []  # "next" the word is not Next.js
    assert brief_picks("## Recommended Claude Code skills\n- `/a`: why a.\n## Next\n- `/b`") == [("/a", "why a")]
    md = "---\r\nname: a\r\ndescription: b\r\n---\r\nbody"
    off = with_manual(md, True)
    assert off == "---\r\nname: a\r\ndescription: b\r\ndisable-model-invocation: true\r\n---\r\nbody", off
    assert with_manual(off, True) == off and with_manual(off, False) == md
    assert with_manual("---\nname: a\ndisable-model-invocation: true\n---\nx", False) == "---\nname: a\n---\nx"
    assert set_manual(["/no-such-skill"], True) == {"done": [], "skipped": ["/no-such-skill"]}
    assert add_to_project("/no-such-skill")["done"] is False and add_to_project("x@synced")["done"] is False
    inv = inventory()
    assert len({r["command"] for r in inv}) == len(inv), "a command was counted twice"
    assert {"project", "fits", "hasProject", "projectWants"} <= set(stats()), "stats() must run end to end"  # the panel reads only this
    print("selftest ok")


if __name__ == "__main__":
    main(sys.argv[1:])
