#!/usr/bin/env bash
# Set up a single-repo App cloud worker checkout: check Node, install locked deps.
# Usage, from the App checkout root: bash scripts/worker-env/app-setup.sh
# Exit 3 = environment problem (wrong Node, missing files, npm failure), never a test result.
set -euo pipefail
CO="$(pwd -P)"
command -v node >/dev/null && command -v npm >/dev/null || { echo 'ENV: node and npm are required' >&2; exit 3; }
[ -f "$CO/package-lock.json" ] || { echo 'ENV: run from the App checkout root (no package-lock.json)' >&2; exit 3; }
v="$(node -v)"
[[ "$v" == v20.19.* ]] || { echo "ENV: Node 20.19.x required, found $v" >&2; exit 3; }
npm ci --no-audit --no-fund --legacy-peer-deps || { echo 'ENV: npm ci failed' >&2; exit 3; }
echo "ENV-PASS app-setup Node $v"
