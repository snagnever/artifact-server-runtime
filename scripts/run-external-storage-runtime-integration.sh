#!/usr/bin/env bash

set -euo pipefail

pnpm build
pnpm test:observability

bash scripts/with-external-storage-test-providers.sh \
  pnpm exec vitest run --coverage --config tests/configs/vitest.external-storage.config.ts \
  --reporter=default \
  --reporter=json \
  --outputFile=project/evidence/external-storage-runtime.json

# The same operations with a database role that Postgres limits to one installation.
ARTIFACT_SERVER_TEST_DATABASE_ROLE=limited \
  bash scripts/with-external-storage-test-providers.sh \
  pnpm exec vitest run --config tests/configs/vitest.external-storage.config.ts \
  --reporter=default \
  tests/integration/external-storage-runtime.test.ts \
  tests/integration/artifact-runtime-documents.test.ts
