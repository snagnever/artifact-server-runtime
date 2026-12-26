/** Marks the versions that a page published. SQLite and D1 use it. */
export const publishedByPageStatement = `ALTER TABLE versions
  ADD COLUMN published_by_page INTEGER NOT NULL DEFAULT 0
    CHECK (published_by_page IN (0, 1))`;

/** Whether a page made the change of one row of `actions`. SQLite and D1 use it. */
export const actionByPageSql = `(action = 'publish' AND EXISTS (
  SELECT 1 FROM versions
  WHERE versions.id = actions.version_id AND versions.published_by_page = 1
))`;
