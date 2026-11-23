#!/usr/bin/env bash
# Renders every mermaid block in docs/ARCHITECTURE.md to docs/diagrams/<name>.svg and .png.
# The name comes from the line "<!-- diagram: NAME -->" just above each block.
# Needs mmdc (npm i -g @mermaid-js/mermaid-cli) and python3.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=docs/diagrams
TMP=$(mktemp -d)
python3 - "$TMP" <<'PY'
import re, sys, pathlib
tmp = pathlib.Path(sys.argv[1])
text = pathlib.Path("docs/ARCHITECTURE.md").read_text()
pat = re.compile(r"<!-- diagram: ([\w-]+) -->\s*```mermaid\n(.*?)```", re.S)
n = 0
for m in pat.finditer(text):
    (tmp / f"{m.group(1)}.mmd").write_text(m.group(2))
    n += 1
print(f"extracted {n} diagrams")
PY
PUP=""
if [ -f "$TMP/puppeteer.json" ]; then PUP="-p $TMP/puppeteer.json"; fi
echo '{"args":["--no-sandbox"]}' > "$TMP/puppeteer.json"
for f in "$TMP"/*.mmd; do
  name=$(basename "$f" .mmd)
  mmdc -i "$f" -o "$OUT/$name.svg" -c docs/diagrams/mermaid-config.json -p "$TMP/puppeteer.json" -b "#F4F4F1" -q
  mmdc -i "$f" -o "$OUT/$name.png" -c docs/diagrams/mermaid-config.json -p "$TMP/puppeteer.json" -b "#F4F4F1" -s 2 -q
  echo "rendered $name"
done
rm -rf "$TMP"
