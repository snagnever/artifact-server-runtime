import {defineDeletedDataContract} from "../support/deleted-data-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineDeletedDataContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
