"""
Cuts Geist and Geist Mono (the UI fonts layout.tsx loads on every page) down to what a page needs first, from the full
fonts in git history:

- src/app/fonts/geist-variable.woff2 and geist-mono-variable.woff2: Latin (the range Google Fonts serves as `latin`)
  and the other characters the UI's own text uses (arrows, ▲ ▼, ≤ ≥, μ and the like, found in src/). These are the
  files next/font preloads.
- src/app/fonts/geist-more-variable.woff2 and geist-mono-more-variable.woff2: every other character the full fonts
  draw (Cyrillic, Greek, more symbols) that the Latin Extended and Vietnamese faces don't cover, as faces with their own
  unicode-range in globals.css, which a browser downloads only when a page shows one of those characters (a driver's
  name on a lap board, say).

Run it after the UI starts using a new symbol, so the symbol is in the preloaded file (until then it still draws in
Geist, from the "more" file):

    python3 -m venv /tmp/lc-fonts && /tmp/lc-fonts/bin/pip install fonttools brotli
    /tmp/lc-fonts/bin/python -I scripts/site/subset-ui-fonts.py

It rewrites the four files and the "more" faces' unicode-range in src/app/globals.css.
"""

import io
import os
import re
import subprocess
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FONTS = os.path.join(ROOT, "src", "app", "fonts")
GLOBALS_CSS = os.path.join(ROOT, "src", "app", "globals.css")
SRC = os.path.join(ROOT, "src")

# The full fonts as they were added (Geist 1.4, Geist Mono 1.4; SIL OFL 1.1, licence in src/app/fonts)
FULL_FONTS_COMMIT = "95d4072c6"
FAMILIES = {
    "geist": "geist-variable.woff2",
    "geist-mono": "geist-mono-variable.woff2",
}

# Google Fonts' `latin` subset
LATIN = (
    "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, "
    "U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD"
)


def parse_range(text):
    out = set()
    for a, b in re.findall(r"U\+([0-9A-Fa-f]+)(?:-([0-9A-Fa-f]+))?", text):
        first = int(a, 16)
        out.update(range(first, (int(b, 16) if b else first) + 1))
    return out


def format_range(codepoints):
    cps = sorted(codepoints)
    spans = []
    start = prev = cps[0]
    for c in cps[1:]:
        if c == prev + 1:
            prev = c
            continue
        spans.append((start, prev))
        start = prev = c
    spans.append((start, prev))
    return ", ".join(f"U+{a:04X}" if a == b else f"U+{a:04X}-{b:04X}" for a, b in spans)


def ext_ranges(css):
    """What the Latin Extended and Vietnamese faces cover: those characters never reach the main font"""
    covered = set()
    for block in re.findall(r"@font-face\s*\{([^}]*)\}", css):
        src = re.search(r'url\("\./fonts/([^"]+)"', block)
        rng = re.search(r"unicode-range:([^;]+);", block)
        if src and rng and ("-latin-ext-" in src.group(1) or "-vietnamese-" in src.group(1)):
            covered |= parse_range(rng.group(1))
    return covered


def used_characters():
    """Every character in the UI's sources and messages"""
    used = set()
    for folder, _dirs, files in os.walk(SRC):
        for name in files:
            if name.endswith((".ts", ".tsx", ".json", ".css")):
                with open(os.path.join(folder, name), encoding="utf-8", errors="ignore") as f:
                    used.update(ord(c) for c in f.read())
    return used


def full_font(file_name):
    blob = subprocess.run(
        ["git", "-C", ROOT, "show", f"{FULL_FONTS_COMMIT}:src/app/fonts/{file_name}"], check=True, capture_output=True
    ).stdout
    return blob


def write_subset(blob, codepoints, out_path):
    options = subset.Options()
    options.layout_features = ["*"]
    options.flavor = "woff2"
    font = TTFont(io.BytesIO(blob))
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=sorted(codepoints))
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(out_path)
    return os.path.getsize(out_path)


def main():
    with open(GLOBALS_CSS, encoding="utf-8") as f:
        css = f.read()
    latin = parse_range(LATIN)
    ext = ext_ranges(css)
    used = used_characters()
    for family, file_name in FAMILIES.items():
        blob = full_font(file_name)
        cps = set(TTFont(io.BytesIO(blob)).getBestCmap())
        first = (cps & latin) | {c for c in cps - latin - ext if c in used}
        more = cps - first - ext
        size = write_subset(blob, first, os.path.join(FONTS, file_name))
        more_name = file_name.replace("-variable", "-more-variable")
        more_size = write_subset(blob, more, os.path.join(FONTS, more_name))
        print(f"{file_name}: {len(first)} characters, {size} bytes; {more_name}: {len(more)} characters, {more_size} bytes")
        # The "more" face's unicode-range in globals.css
        pattern = re.compile(r'(url\("\./fonts/' + re.escape(more_name) + r'"\)[^}]*?unicode-range:)[^;]+;', re.S)
        css, n = pattern.subn(lambda m: f"{m.group(1)} {format_range(more)};", css)
        if n != 1:
            sys.exit(f"{GLOBALS_CSS}: no @font-face for {more_name}")
    with open(GLOBALS_CSS, "w", encoding="utf-8") as f:
        f.write(css)


if __name__ == "__main__":
    main()
