import {openSqliteDocumentStorage} from "../support/document-storage.js";
import {definePublicLinkBlockContract} from "../support/public-link-block-contract.js";

definePublicLinkBlockContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
