import {defineArtifactDocumentContract} from "../support/artifact-document-contract.js";
import {definePageMessageContract} from "../support/page-message-contract.js";
import {definePagePresenceContract} from "../support/page-presence-contract.js";
import {definePagePublicationContract} from "../support/page-publication-contract.js";
import {definePageQuestionContract} from "../support/page-question-contract.js";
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

definePageMessageContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});

definePagePresenceContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});

definePagePublicationContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});

definePageQuestionContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
