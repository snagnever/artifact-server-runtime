import {defineArtifactLibraryContract} from "../support/artifact-library-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineArtifactLibraryContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
