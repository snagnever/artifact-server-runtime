import { z } from "zod";

import type {
  HtmlAnnotationTarget,
  HtmlElementAnchor,
} from "@plannotator/ui/components/html-viewer";

import {
  bridgeProtocolVersion,
  connectMessageType,
} from "@/page-runtime/protocol";

/** Protocol version carried by every host <-> review-frame message. */
export const reviewProtocolVersion = 1;

const versionSchema = z.literal(reviewProtocolVersion);

const anchorPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

/**
 * Trust-boundary caps mirror @plannotator/ui's own parent-side validation
 * (useHtmlAnnotation.ts:120-140) so a stored anchor can never be larger than
 * one the viewer would have produced.
 */
const htmlElementAnchorSchema = z.object({
  point: anchorPointSchema.optional(),
  selector: z.string().min(1).max(1_024),
  tagName: z.string().min(1).max(64),
  text: z.string().max(400).optional(),
});

const htmlAnnotationTargetSchema = z.object({
  anchor: htmlElementAnchorSchema.optional(),
  label: z.string().max(64).optional(),
  text: z.string().max(10_000),
});

/**
 * The anchor shape this client stores on a comment thread. The server treats
 * it as opaque, so the frame is its only reader: anything it does not
 * recognise (a whole-file `{kind: "page"}` anchor, an anchor written by a
 * future client) becomes `null` and the thread simply gets no page marker,
 * which is the same fail-closed outcome the bridge's own anchor builder uses.
 */
export const reviewAnchorSchema = z.object({
  htmlAdditionalTargets: z.array(htmlAnnotationTargetSchema).max(16).optional(),
  htmlAnchor: htmlElementAnchorSchema.nullable(),
  originalText: z.string().max(10_000),
  /** A page wrote the first text of the comment, and the author accepted it. */
  proposedBy: z.literal("page").optional(),
});

const optionalAnchorSchema = reviewAnchorSchema.nullable().catch(null);

/** One comment thread as the host projects it into the page. */
export const reviewAnnotationSchema = z.object({
  anchor: optionalAnchorSchema,
  body: z.string(),
  state: z.enum(["open", "resolved"]),
  threadId: z.string().min(1),
});

const themeTokensSchema = z.record(
  z.string().regex(/^--[a-z0-9-]+$/iu),
  z.string().max(256),
);

const pageThemeSchema = z.enum(["auto", "dark", "light"]);

const targetKeySchema = z.string().min(1).max(64);

/** A page can suggest targets. The trusted shell alone supplies the file,
 * version, author and body and decides when to submit a comment. */
const selectionSchema = z.object({
  anchor: reviewAnchorSchema,
  /** The person chose the target with the keyboard, so the keyboard returns to it. */
  byKeyboard: z.boolean().optional(),
  // Only a hint for the private draft digest. A position is never an anchor.
  draftPositions: z.array(z.string().min(1).max(1_024).nullable()).max(17).optional(),
  keys: z.array(targetKeySchema).max(17),
  label: z.string().max(64).optional(),
  serial: z.number().int().positive(),
}).strict().refine(({anchor, draftPositions, keys}) => {
  const extra = anchor.htmlAdditionalTargets?.length ?? 0;
  return (keys.length === extra + 1 || (keys.length === 0 && extra === 0))
    && (draftPositions === undefined || draftPositions.length === keys.length)
    && new Set(keys).size === keys.length
    && (anchor.htmlAnchor !== null || anchor.originalText.trim() !== "");
});

export type ReviewSelection = z.infer<typeof selectionSchema>;

/** A box in the window. The page chooses it, so it only moves a card of Review. */
export const pageBoxSchema = z.object({
  height: z.number().min(0),
  left: z.number(),
  top: z.number(),
  width: z.number().min(0),
}).strict();

export type PageBox = z.infer<typeof pageBoxSchema>;

/** The `#name` of an address with its first character, or an empty text. */
export const fragmentSchema = z.string().max(2_000).regex(/^(?:#\S*)?$/u);

export const scrollDirectionSchema = z.enum(["back", "forward"]);

/** One error that the browser reported for a page. */
const pageErrorSchema = z.object({
  kind: z.enum(["blocked", "resource", "script"]),
  /** The line in the file, or null if it is not known. */
  line: z.number().int().positive().nullable(),
  message: z.string().max(2_000),
  /** A file of the version or another address. Null for the page itself. */
  source: z.string().max(2_000).nullable(),
}).strict();

export type PageError = z.infer<typeof pageErrorSchema>;

/** One control of a page that the person changed. */
const typedFieldSchema = z.object({
  /** Whether a check box or a radio button is selected. */
  checked: z.boolean().nullable(),
  /** What finds the same control in the next version. */
  key: z.string().max(500),
  /** The text of a field, or the selected values of a list. */
  values: z.array(z.string().max(200_000)).max(1_000),
}).strict();

export const typedFieldsSchema = z.array(typedFieldSchema).max(500);

export type TypedField = z.infer<typeof typedFieldSchema>;

/** Every message the host is allowed to send into the review frame. */
export const hostMessageSchema = z.discriminatedUnion("type", [
  z.object({
    action: z.enum(["clear", "flash", "remove", "pick", "stop"]),
    key: targetKeySchema.optional(),
    serial: z.number().int().positive(),
    type: z.literal("as-review-edit-selection"),
    v: versionSchema,
  }).strict(),
  z.object({
    annotateModeActive: z.boolean().optional(),
    annotations: z.array(reviewAnnotationSchema),
    baseHref: z.string().nullable(),
    /** The page can connect to the documents of its artifact. */
    connectsData: z.boolean().optional(),
    entryPath: z.string(),
    /** The `#name` that the page opens with. */
    fragment: fragmentSchema.optional(),
    html: z.string(),
    isLight: z.boolean(),
    /** The frame relays the link clicks of this document. */
    linkRelay: z.boolean().optional(),
    /** The theme that the page gets. */
    pageTheme: pageThemeSchema,
    readOnly: z.boolean(),
    /** What the person typed in the earlier version of this page. */
    typedFields: typedFieldsSchema.optional(),
    themeTokens: themeTokensSchema,
    type: z.literal("as-review-init"),
    v: versionSchema,
  }),
  z.object({
    annotations: z.array(reviewAnnotationSchema),
    type: z.literal("as-review-annotations"),
    v: versionSchema,
  }),
  z.object({
    isLight: z.boolean(),
    pageTheme: pageThemeSchema,
    themeTokens: themeTokensSchema,
    type: z.literal("as-review-theme"),
    v: versionSchema,
  }),
  z.object({
    active: z.boolean(),
    type: z.literal("as-review-annotate-mode"),
    v: versionSchema,
  }),
  z.object({
    threadId: z.string().nullable(),
    type: z.literal("as-review-focus"),
    v: versionSchema,
  }),
  z.object({
    fragment: fragmentSchema,
    type: z.literal("as-review-set-fragment"),
    v: versionSchema,
  }).strict(),
  z.object({
    /** The keyboard moves to a passage of the page, in Comment mode. */
    type: z.literal("as-review-choose-passage"),
    v: versionSchema,
  }).strict(),
  z.object({
    /** Carries the port that receives the fields as its transferred object. */
    type: z.literal("as-review-read-fields"),
    v: versionSchema,
  }).strict(),
]);

export type HostMessage = z.infer<typeof hostMessageSchema>;
export type ReviewAnnotation = z.infer<typeof reviewAnnotationSchema>;
export type ReviewAnchor = z.infer<typeof reviewAnchorSchema>;
export type ReviewInit = Extract<HostMessage, {type: "as-review-init"}>;
export type ReviewTheme = Extract<HostMessage, {type: "as-review-theme"}>;

/**
 * A link click inside a document: an ordinary web or mail address to open in a
 * new tab, or, in Markdown, another file in the same version.
 */
export const reviewLinkSchema = z.discriminatedUnion("kind", [
  z.object({
    href: z.string().max(4096).refine(isOpenableUrl),
    kind: z.literal("external"),
  }).strict(),
  z.object({
    kind: z.literal("path"),
    path: z.string().min(1).max(1024),
  }).strict(),
]);

export type ReviewLink = z.infer<typeof reviewLinkSchema>;

/** Only absolute http, https, and mailto addresses may leave the sandbox. */
export function isOpenableUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
}

/** The message with which the page script offers one port. */
export const pageConnectSchema = z.object({
  key: z.string(),
  protocol: z.literal(bridgeProtocolVersion),
  type: z.literal(connectMessageType),
}).strict();

/** Every message the review frame sends back to the host. */
export const frameMessageSchema = z.discriminatedUnion("type", [
  z.object({
    /** Carries the one port of the page as its transferred object. */
    type: z.literal("as-review-data-connect"),
    v: versionSchema,
  }).strict(),
  z.object({
    type: z.literal("as-review-ready"),
    v: versionSchema,
  }),
  z.object({
    selection: selectionSchema.nullable(),
    type: z.literal("as-review-selection"),
    v: versionSchema,
  }).strict(),
  z.object({
    /** Where the selected part is in the review frame. */
    box: pageBoxSchema,
    type: z.literal("as-review-selection-place"),
    v: versionSchema,
  }).strict(),
  z.object({
    /** Where the mark of the selected comment is, or null when it is not visible. */
    box: pageBoxSchema.nullable(),
    threadId: z.string().min(1),
    type: z.literal("as-review-mark-place"),
    v: versionSchema,
  }).strict(),
  z.object({
    threadId: z.string().nullable(),
    type: z.literal("as-review-select"),
    v: versionSchema,
  }),
  z.object({
    active: z.boolean(),
    type: z.literal("as-review-annotate-mode-request"),
    v: versionSchema,
  }),
  z.object({
    threadIds: z.array(z.string()),
    type: z.literal("as-review-unanchored"),
    v: versionSchema,
  }),
  z.object({
    link: reviewLinkSchema,
    type: z.literal("as-review-open-link"),
    v: versionSchema,
  }),
  z.object({
    fragment: fragmentSchema,
    type: z.literal("as-review-fragment"),
    v: versionSchema,
  }).strict(),
  z.object({
    error: pageErrorSchema,
    type: z.literal("as-review-page-error"),
    v: versionSchema,
  }).strict(),
  z.object({
    direction: scrollDirectionSchema,
    type: z.literal("as-review-page-scroll"),
    v: versionSchema,
  }).strict(),
]);

export type FrameMessage = z.infer<typeof frameMessageSchema>;

/** Build the anchor stored on a thread from what the viewer emitted. */
export function reviewAnchorFrom(
  originalText: string,
  htmlAnchor: HtmlElementAnchor | undefined,
  htmlAdditionalTargets: HtmlAnnotationTarget[] | undefined,
): ReviewAnchor {
  const anchor: ReviewAnchor = {
    htmlAnchor: htmlAnchor ?? null,
    originalText,
  };
  if (htmlAdditionalTargets !== undefined && htmlAdditionalTargets.length > 0) {
    return {...anchor, htmlAdditionalTargets};
  }
  return anchor;
}
