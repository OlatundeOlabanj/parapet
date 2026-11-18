#!/usr/bin/env bash
# Usage: bash tools/pack-outbox.sh acc1|acc2|acc3
# Zips only your own folders so the owner can hand them to the controller.
set -euo pipefail
case "${1:-}" in
  acc1) paths=(contracts foundry.toml acc1-LOG.md NEEDS_CONTROLLER.md) ;;
  acc2) paths=(engine agent merchant sdk deploy Dockerfile docker-compose.yml acc2-LOG.md NEEDS_CONTROLLER.md) ;;
  acc3) paths=(web README.md docs/diagrams docs/DEMO_SCRIPT.md docs/SUBMISSION_CHECKLIST.md acc3-LOG.md NEEDS_CONTROLLER.md) ;;
  *) echo "usage: bash tools/pack-outbox.sh acc1|acc2|acc3"; exit 1 ;;
esac
existing=()
for p in "${paths[@]}"; do [ -e "$p" ] && existing+=("$p"); done
[ ${#existing[@]} -gt 0 ] || { echo "nothing to pack yet"; exit 1; }
out="outbox-$1-$(date +%Y%m%d-%H%M).zip"
zip -r -q "$out" "${existing[@]}" -x "*/node_modules/*" "*/out/*" "*/cache/*" "*/broadcast/*" "*/lib/*" "*.env" "*.env.*" "*.key"
echo "wrote $out"
