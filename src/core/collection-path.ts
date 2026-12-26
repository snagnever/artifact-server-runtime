import type {
  RuntimeCollectionAccess,
  RuntimeDeclaration,
} from "./artifact-runtime.js";

const name = "[a-z][a-z0-9_-]{0,63}";
const documentId = "[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}";

/** The name of a collection at the top of an artifact. */
export const collectionNamePattern = new RegExp(`^${name}$`, "u");

/** The ID of a document. */
export const documentIdPattern = new RegExp(`^${documentId}$`, "u");

/** 1 to 3 collection names with the ID of a document between them. */
export const collectionPathPattern = new RegExp(
  `^${name}(?:/${documentId}/${name}){0,2}$`,
  "u",
);

/** 1 to 3 collection names with a name in braces between them. */
export const declaredPathPattern = new RegExp(
  `^${name}(?:/\\{${name}\\}/${name}){0,2}$`,
  "u",
);

/**
 * Replace each document segment of a path or of a declared path by `{}`. A
 * declared path matches a collection exactly if both give the same result.
 */
export function collectionLevel(path: string): string {
  return path
    .split("/")
    .map((segment, index) => index % 2 === 0 ? segment : "{}")
    .join("/");
}

/** One path of a declaration with its access levels. */
export interface DeclaredCollection {
  readonly access: RuntimeCollectionAccess;
  readonly path: string;
}

/** The declared collections, found by the level of their paths. */
export type DeclaredCollections = ReadonlyMap<string, DeclaredCollection>;

/** Prepare the search for the declared path that matches a collection. */
export function declaredCollections(
  declaration: RuntimeDeclaration | null,
): DeclaredCollections {
  return new Map(
    Object.entries(declaration?.data.collections ?? {}).map(
      ([path, access]) => [collectionLevel(path), {access, path}],
    ),
  );
}
