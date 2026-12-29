/** Add the description that the entry page of a version declares. Every database uses it. */
export const pageDescriptionStatement =
  "ALTER TABLE versions ADD COLUMN description TEXT";

/** The same text in the form that the search compares. */
export const pageSearchDescriptionStatement =
  "ALTER TABLE versions ADD COLUMN search_description TEXT";

/** Add the icon that the entry page of a version declares. Every database uses it. */
export const pageIconStatement = "ALTER TABLE versions ADD COLUMN icon TEXT";

/** Add the icon that an agent chose for an artifact, as a name or an SVG. Every database uses it. */
export const chosenIconStatement = "ALTER TABLE artifacts ADD COLUMN chosen_icon TEXT";
