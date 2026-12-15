#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dir=$(mktemp -d "${TMPDIR:-/tmp}/psv-observations-XXXXXX")
echo "Consumer: $dir"
pnpm --dir packages/core build
(cd packages/core && npm pack --pack-destination "$dir" --silent)
cp benchmarks/observations/{task.md,prepare.mjs} eng.traineddata "$dir"
mkdir -p "$dir"/baseline/{inventory,crm}
cp benchmarks/results/inventory-maintenance/theme/stock-24.png "$dir/baseline/inventory/blank.png"
cp packages/core/tests/fixtures/crm-save-ocr.png "$dir/baseline/crm/blank.png"
version=$(node -p "require('./packages/core/node_modules/@playwright/test/package.json').version")
cd "$dir"
echo '{"private":true,"type":"module"}' > package.json
npm install --no-audit --no-fund --ignore-scripts ./rickcedwhat-*.tgz "@playwright/test@$version"
node prepare.mjs
