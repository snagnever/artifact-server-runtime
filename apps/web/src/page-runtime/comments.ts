import type {CommentTarget} from "./protocol.ts";

/** A comment that a page wrote and the person can change before it is stored. */
export interface ProposedComment {
  readonly body: string;
  /** Store the text of the person. A false result keeps the question open. */
  readonly post: (body: string, idempotencyKey: string) => Promise<boolean>;
  readonly target: CommentTarget | null;
}
