import {defineConfig} from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      include: ["src/external-storage/**/*.ts", "src/storage/postgres-*.ts"],
      provider: "v8",
      reporter: ["text", "json-summary", "html"],
      reportsDirectory: "coverage/external-storage-runtime",
    },
    fileParallelism: false,
    include: [
      "tests/integration/artifact-runtime-documents.test.ts",
      "tests/integration/backup.test.ts",
      "tests/integration/external-storage-runtime.test.ts",
      "tests/integration/person-deletion.test.ts",
      "tests/integration/postgres-rds-iam-authentication.test.ts",
      "tests/integration/row-security.test.ts",
      "tests/integration/workspace-service.test.ts",
    ],
    pool: "forks",
    testTimeout: 60_000,
  },
});
