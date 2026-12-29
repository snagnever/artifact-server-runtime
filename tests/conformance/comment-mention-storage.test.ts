import {defineCommentMentionContract} from "../support/comment-mention-contract.js";
import {openSqliteDocumentStorage} from "../support/document-storage.js";

defineCommentMentionContract({
  name: "SQLite",
  openStorage: openSqliteDocumentStorage,
});
