#!/bin/bash
set -eu
mkdir -p /logs/verifier
cd /app
cp /tests/budget.mjs /app/budget.mjs
cp /tests/coverage.mjs /app/coverage.mjs
cp /tests/verify.mjs /app/.benchmark-verify.mjs
node /app/.benchmark-verify.mjs
