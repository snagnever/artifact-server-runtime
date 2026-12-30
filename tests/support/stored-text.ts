import {z} from "zod";

import type {DocumentStorage} from "./document-storage.js";

const columnsSchema = z.array(z.object({columnName: z.string(), tableName: z.string()}));

/** The columns of each table, in the words of each database. */
const columnQueries = {
  postgres: `SELECT table_name AS "tableName", column_name AS "columnName"
    FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type = 'text'`,
  sqlite: `SELECT entry.name AS "tableName", field.name AS "columnName"
    FROM sqlite_schema AS entry, pragma_table_info(entry.name) AS field
    WHERE entry.type = 'table' AND entry.name NOT LIKE 'sqlite_%'
      AND entry.name NOT LIKE '\\_cf\\_%' ESCAPE '\\'`,
} as const;

/** Name each table that holds one of these texts in some column. */
export async function tablesWith(
  storage: Pick<DocumentStorage, "rows">,
  dialect: keyof typeof columnQueries,
  texts: readonly string[],
): Promise<readonly string[]> {
  const columns = columnsSchema.parse(await storage.rows(
    columnQueries[dialect],
  ));
  const tables = Map.groupBy(columns, ({tableName}) => tableName);
  const found = await Promise.all([...tables].map(async ([table, fields]) => {
    const matches = fields.flatMap(({columnName}) =>
      texts.map((text) => `"${columnName}" LIKE '%${text}%'`));
    const rows = await storage.rows(
      `SELECT 1 AS found FROM "${table}" WHERE ${matches.join(" OR ")} LIMIT 1`,
    );
    return rows.length > 0 ? [table] : [];
  }));
  return found.flat().toSorted();
}
