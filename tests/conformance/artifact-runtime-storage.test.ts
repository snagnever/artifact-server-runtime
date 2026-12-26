import {defineArtifactDocumentContract} from "../support/artifact-document-contract.js";
import {definePagePublicationContract} from "../support/page-publication-contract.js";
import {defineUploadedFileContract} from "../support/uploaded-file-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineArtifactDocumentContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});

defineUploadedFileContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});

definePagePublicationContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
