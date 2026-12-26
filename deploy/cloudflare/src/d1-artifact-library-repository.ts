import type {ArtifactLibraryRepository} from
  "../../../src/core/artifact-library.js";
import {createSqliteArtifactLibraryRepository} from
  "../../../src/storage/artifact-library-statements.js";

/** Store folders and pins in one D1 database. */
export function createD1ArtifactLibraryRepository(
  database: D1Database,
): ArtifactLibraryRepository {
  return createSqliteArtifactLibraryRepository(async (statements) => {
    const results = await database.batch<object>(
      statements.map(({sql, values}) => database.prepare(sql).bind(...values)),
    );
    return results.map(({results: rows}) => rows);
  });
}
