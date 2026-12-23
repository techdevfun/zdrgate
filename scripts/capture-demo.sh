#!/usr/bin/env bash
# Capture a real transcript from live CLI runs: an exposed route spec,
# a review spec with a stale audit, and a clear spec. Never hand-edit
# the output. Audit dates in the examples are pinned, so --today is
# pinned too and the transcript stays reproducible.
set -u
cd "$(dirname "$0")/.."
npm run build >/dev/null
out="demo/transcript.txt"
: > "$out"
run() {
  printf '$ node dist/cli.js' >> "$out"
  for arg in "$@"; do printf ' %s' "$arg" >> "$out"; done
  printf '\n' >> "$out"
  node dist/cli.js "$@" >> "$out" 2>&1
  echo "exit: $?" >> "$out"
  echo "" >> "$out"
}
echo "# zdrgate 0.1.0 - a ZDR badge is a claim, an audit is evidence" >> "$out"
echo "# synthetic fixtures (examples/): placeholder providers and audit URLs" >> "$out"
echo "" >> "$out"
run check examples/exposed.routes.json --today 2026-12-23
echo "# same gateway, weaker problem: the audit behind verified went stale" >> "$out"
run check examples/review.routes.json --today 2026-12-23
echo "# confidential data on fresh audited providers, split key scopes" >> "$out"
run check examples/clear.routes.json --today 2026-12-23
wc -l "$out"
