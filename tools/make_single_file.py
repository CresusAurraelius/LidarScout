# -*- coding: utf-8 -*-
"""
make_single_file.py -- puts index.html and its js/ files into one html file,
for places that only take a single file. The site itself doesn't need this.

Plain Python, nothing to install. Press F5 in Spyder, or:
    python tools/make_single_file.py
"""

# %% CONFIG
PAGE = "index.html"
OUTPUT = "dist/lidarscout.html"      # dist/ is not committed

# %% CODE
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
page = (root / PAGE).read_text(encoding="utf-8")


def inline(match):
    code = (root / match[1]).read_text(encoding="utf-8")
    return "<script>\n" + code.replace("</script", "<\\/script") + "</script>"


page = re.sub(r'<script src="(js/[^"]+)"></script>', inline, page)
out = root / OUTPUT
out.parent.mkdir(exist_ok=True)
out.write_text(page, encoding="utf-8")
print(f"wrote {out} ({len(page) / 1000:.0f} kB)")
