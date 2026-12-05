#!/bin/bash
set -eu
mkdir -p /logs/verifier
cd /app
cp /tests/verify.mjs /app/.benchmark-verify.mjs
node /app/.benchmark-verify.mjs
