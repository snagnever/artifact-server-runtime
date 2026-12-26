import type {CommentTarget} from "@/page-runtime/protocol";
import type {ReviewAnchor} from "@/review-frame/protocol";

/** Convert the element that a page names into the anchor of a comment. */
export function anchorOfTarget(target: CommentTarget): ReviewAnchor {
  const {label, selector, tagName, text} = target;
  return {
    htmlAnchor: {selector, tagName, text},
    originalText: text === "" ? `[element: ${label}]` : text,
  };
}

/** The anchor of a comment that a page proposed and the person accepted. */
export function proposedAnchor(target: CommentTarget | null): ReviewAnchor {
  return {
    ...target === null
      ? {htmlAnchor: null, originalText: ""}
      : anchorOfTarget(target),
    proposedBy: "page",
  };
}
