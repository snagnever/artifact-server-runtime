/** The name in a comment whose author deleted the account. */
export const deletedPersonName = "Deleted person";

/** The name in a delivery to an agent whose person deleted the account. */
export const deletedAgentName = "Deleted agent";

/** The first owner of a workspace whose owner deleted the account. */
export const deletedOwnerEmail = "nobody@deleted.invalid";

/** One active workspace that has no other active owner. */
export interface OnlyOwnedWorkspace {
  readonly name: string;
  readonly title: string;
}

/** What the deletion of one person changed, or the workspaces that stop it. */
export type AccountDeletion<Credential> =
  | {
    readonly kind: "deleted";
    /** The browser sessions and the keys that a process can still remember. */
    readonly credentials: readonly Credential[];
    /** The workspaces in which the person had data. */
    readonly workspaces: number;
  }
  | {
    readonly kind: "only_owner";
    readonly workspaces: readonly OnlyOwnedWorkspace[];
  }
  | {readonly kind: "unknown"};
