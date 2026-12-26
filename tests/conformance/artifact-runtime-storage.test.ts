import {defineArtifactDocumentContract} from "../support/artifact-document-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineArtifactDocumentContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
