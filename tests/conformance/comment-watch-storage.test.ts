import {defineCommentWatchContract} from "../support/comment-watch-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineCommentWatchContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
