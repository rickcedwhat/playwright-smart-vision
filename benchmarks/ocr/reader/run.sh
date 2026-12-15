#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=$(mktemp -d "${TMPDIR:-/tmp}/psv-reader-XXXXXX")
echo "Installed consumer and test output: $dir"
pnpm --dir packages/core build
(cd packages/core && npm pack --pack-destination "$dir" --silent)
cp benchmarks/ocr/reader/{rapid.ts,rapid.py,proof.spec.ts} eng.traineddata "$dir/"
mkdir "$dir/images"
cp packages/demo-app/index.html "$dir/"
cp packages/demo-app/review/dropdowns-menu.png "$dir/images/"
cp benchmarks/results/inventory-maintenance/theme/{stock-24,stock-0,warehouse-title-gold}.png "$dir/images/"
version=$(node -p "require('./packages/core/node_modules/@playwright/test/package.json').version")
cd "$dir"
echo '{"private":true,"type":"module"}' > package.json
npm install --no-audit --no-fund --ignore-scripts ./rickcedwhat-*.tgz "@playwright/test@$version" typescript@5.8.3 @types/node@22
./node_modules/.bin/tsc --noEmit --strict --module nodenext --target es2022 --skipLibCheck *.ts
./node_modules/.bin/playwright test proof.spec --reporter=line --workers=1
