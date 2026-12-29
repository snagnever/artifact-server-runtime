import {openSqliteDocumentStorage} from "../support/document-storage.js";
import {defineProjectAccessContract} from "../support/project-access-contract.js";

defineProjectAccessContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
