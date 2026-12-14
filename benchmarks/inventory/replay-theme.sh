#!/usr/bin/env bash
# Run one fresh prepare-theme output. Never reuse an already graded directory.
set -eu
trial=$(cd "${1:?Pass a prepared Inventory theme directory}" && pwd -P)
test -f "$trial/inputs.json"
if [ -e "$trial/logs/verifier" ]; then
  echo 'Choose a fresh trial directory to preserve earlier evidence.' >&2
  exit 1
fi
docker run --rm --shm-size=1g -e CI=1 -w /app \
  -v "$trial/app:/app" -v "$trial/tests:/tests:ro" \
  -v "$trial/logs:/logs" -v "$trial/index.html:/index.html:ro" \
  mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27 \
  bash -ec '
    npm ci --ignore-scripts --no-audit --no-fund
    node -e "
      const html = require(\"node:fs\").readFileSync(\"/index.html\");
      require(\"node:http\").createServer((req, res) => {
        res.setHeader(\"Content-Type\", \"text/html; charset=utf-8\");
        res.end(html);
      }).listen(3456, \"127.0.0.1\");
    " &
    bash /tests/test.sh
  '
mode=$(node --input-type=module - "$trial" <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = file => JSON.parse(fs.readFileSync(process.argv[2] + '/' + file));
const evaluation = read('logs/verifier/evaluation.json');
assert(evaluation.acceptance.claimsComplete);
assert.deepEqual(evaluation.errors, []);
assert.deepEqual(evaluation.sourceFlags, []);
assert.equal(evaluation.executions.length, 3);
assert(evaluation.executions.every(run => run.tests === 1 && !run.skipped));
const { mode } = read('inputs.json');
if (mode !== 'regression') assert(evaluation.automatedChecksPassed);
console.log(mode);
JS
)
if [ "$mode" = regression ]; then
  node "$(dirname "$0")/../negative-controls.mjs" grade "$trial/logs"
fi
