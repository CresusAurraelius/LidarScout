# -*- coding: utf-8 -*-
"""
check_agents.py -- checks that a project's AI guide still matches the project.

Plain Python, nothing to install, no AI. Press F5 in Spyder, or:
    python tools/check_agents.py

It checks that:
  - AGENTS.md, CLAUDE.md and STATUS.md exist, and CLAUDE.md just points at AGENTS.md
  - AGENTS.md has the standard sections, and neither guide has grown too long
  - every file named in the "Where to change what" table exists
  - every "Search for" text is really in that file
  - big code files have a "Search for" text, so nobody has to read them whole
"""

# %% CONFIG
PROJECTS = []             # folders to check, e.g. ["C:/code/LidarScout"]; empty = this project
MAX_AGENTS_WORDS = 900    # AGENTS.md is read at the start of every chat, so keep it short
MAX_STATUS_WORDS = 400
BIG_FILE_LINES = 800      # code files longer than this need a "Search for" text
CODE_TYPES = (".py", ".js", ".mjs", ".ts", ".tsx", ".html", ".css", ".kt", ".java", ".m")
SKIP_FOLDERS = {".git", "node_modules", "build", "dist", "vendor", "archive", "data", "__pycache__"}
MAP_HEADING = "## Where to change what"
HEADINGS = ["## Rules", MAP_HEADING, "## Run and check", "## Gotchas", "## Before you finish"]

# %% CODE
import os
import re
import sys
from pathlib import Path


def read(path):
    return path.read_text(encoding="utf-8", errors="replace")


def map_rows(text):
    """The table under MAP_HEADING, as (files, search texts) for each row."""
    section = text.split(MAP_HEADING, 1)[1].split("\n## ", 1)[0]
    lines = [line for line in section.splitlines() if line.startswith("|")]
    rows = []
    for line in lines[2:]:                       # skip the header and the |---| line
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 2:
            files = re.findall(r"`([^`]+)`", cells[1])
            marks = re.findall(r"`([^`]+)`", cells[2]) if len(cells) > 2 else []
            rows.append((files, marks))
    return rows


def code_files(root):
    for folder, subfolders, names in os.walk(root):
        subfolders[:] = [s for s in subfolders if s not in SKIP_FOLDERS]
        for name in names:
            if name.endswith(CODE_TYPES):
                yield Path(folder) / name


def check_map(root, text):
    problems, searchable = [], set()
    rows = map_rows(text)
    if not rows:
        problems.append("the map table is empty")
    for files, marks in rows:
        if not files:
            problems.append("a map row names no file (put file names in `backticks`)")
        found = [f for f in files if (root / f).exists()]
        problems += [f"map names a missing file: {f}" for f in files if f not in found]
        texts = {f: read(root / f) for f in found if (root / f).is_file()}
        for mark in marks:
            hits = [f for f in texts if mark in texts[f]]
            searchable.update(hits)
            if texts and not hits:
                problems.append(f'"{mark}" is no longer in {", ".join(texts)}')
    for path in code_files(root):
        name = path.relative_to(root).as_posix()
        lines = read(path).count("\n")
        if lines > BIG_FILE_LINES and name not in searchable:
            problems.append(f'{name} has {lines} lines and no "Search for" text in the map')
    return problems


def check(root):
    missing = [n for n in ("AGENTS.md", "CLAUDE.md", "STATUS.md") if not (root / n).exists()]
    problems = [f"missing {n}" for n in missing]
    if "CLAUDE.md" not in missing and read(root / "CLAUDE.md").strip() != "@AGENTS.md":
        problems.append("CLAUDE.md should hold one line: @AGENTS.md")
    for name, limit in (("AGENTS.md", MAX_AGENTS_WORDS), ("STATUS.md", MAX_STATUS_WORDS)):
        if name not in missing:
            words = len(read(root / name).split())
            if words > limit:
                problems.append(f"{name} has {words} words (limit {limit}); move detail into docs/")
    if "AGENTS.md" not in missing:
        text = read(root / "AGENTS.md")
        problems += [f'AGENTS.md has no "{h}" section' for h in HEADINGS if h not in text]
        if MAP_HEADING in text:
            problems += check_map(root, text)
    return problems


def main():
    roots = [Path(p) for p in PROJECTS] or [Path(__file__).resolve().parents[1]]
    total = 0
    for root in roots:
        problems = check(root) if root.is_dir() else ["folder not found"]
        total += len(problems)
        print(f"{root.name}: {'OK' if not problems else str(len(problems)) + ' problem(s)'}")
        for p in problems:
            print("  - " + p)
    return total


if __name__ == "__main__":
    if main():
        sys.exit(1)
