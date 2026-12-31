import { z } from "zod";

import {
  deviceUses,
  type DocumentValue,
  type JsonValue,
  type PagePanel,
  pagePanels,
  type PublishedText,
  type QueryOptions,
} from "@/page-runtime/protocol";

import {type ArtifactPicture, iconFromText} from "../../../../src/core/drawn-icon.js";
import {
  artifactMentionSchema,
  mentionCandidatesSchema,
  type MentionInput,
  ownMentionsSchema,
} from "./mentions.ts";
import {listedAdministratorSchema, ownAccountSchema} from "./membership.ts";
import {personName} from "@/language/server-text";
import {authorName} from "./author-name";
import {type AppearanceSettings, appearanceSchema} from "./appearance.ts";
import {folderEnvelopeSchema, listedFolderSchema, placementSchema} from "./library.ts";

const accessSettingSchema = z.enum(["account_required", "public_link", "restricted"]);
const reviewModeSchema = z.enum(["annotate", "interact"]);
const membershipRoleSchema = z.enum(["administrator", "member", "owner"]);
const principalKindSchema = z.enum(["human", "service"]);
const capabilitySchema = z.enum([
  "agent:connect",
  "artifact:create",
  "artifact-data:write",
  "comment:write",
  "content-session:issue",
  "artifact:manage:any",
  "artifact:publish:any",
  "artifact:read",
  "project:manage",
]);

const principalSchema = z.object({
  authorizedByPrincipalId: z.string().nullable(),
  capabilities: z.array(capabilitySchema),
  displayName: z.string().optional(),
  id: z.string(),
  installationId: z.string(),
  kind: principalKindSchema,
  membershipRole: membershipRoleSchema,
});

const disabledGitHistoryCapability = {
  limits: {
    fileCopyBytes: 10 * 1024 * 1024,
    logicalCopiedBytes: 0,
    logicalReservedBytes: 0,
    storageBudgetBytes: null,
    versionCopyBytes: 50 * 1024 * 1024,
  },
  provider: null,
  providerState: "disabled" as const,
};
const gitHistoryCapabilitySchema = z.object({
  limits: z.object({
    fileCopyBytes: z.number().int().nonnegative(),
    logicalCopiedBytes: z.number().int().nonnegative(),
    logicalReservedBytes: z.number().int().nonnegative(),
    storageBudgetBytes: z.number().int().nonnegative().nullable(),
    versionCopyBytes: z.number().int().nonnegative(),
  }),
  provider: z.literal("cloudflare-artifacts").nullable(),
  providerState: z.enum([
    "disabled",
    "checking",
    "available",
    "degraded",
    "misconfigured",
    "migration-required",
  ]),
});

/**
 * What this deployment offers beyond the shared surface. A deployment that
 * never learned the field is a deployment without the capability, so the
 * default keeps every gated affordance hidden rather than guessed at.
 */
const deploymentCapabilitiesSchema = z.object({
  gitHistory: gitHistoryCapabilitySchema.default(disabledGitHistoryCapability),
  linkedArtifacts: z.boolean(),
  workspaces: z.boolean().default(false),
}).default({
  gitHistory: disabledGitHistoryCapability,
  linkedArtifacts: false,
  workspaces: false,
});

const sessionSchema = z.object({
  authenticationMethod: z.enum(["bearer", "session"]),
  capabilities: deploymentCapabilitiesSchema,
  principal: principalSchema,
});

const workspaceChoicesSchema = z.object({
  accountUrl: z.url(),
  workspaces: z.array(z.object({
    current: z.boolean(),
    enterUrl: z.url(),
    name: z.string(),
    title: z.string(),
  })),
});

const invitationSchema = z.object({
  createdAt: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  id: z.string(),
  invitedBy: z.string(),
  role: z.enum(["administrator", "member"]),
});
const issuedInvitationSchema = z.object({
  invitation: invitationSchema,
  url: z.url(),
});

const accessContextSchema = z.discriminatedUnion("accessMode", [
  z.object({
    accessMode: z.literal("local_owner"),
    login: z.object({kind: z.literal("local_owner")}),
  }),
  z.object({
    accessMode: z.literal("private_team"),
    login: z.object({kind: z.enum(["oidc", "workos"])}),
  }),
]);

const sourceFreshnessSchema = z.enum([
  "in-sync",
  "missing",
  "modified",
  "unreadable",
]);

/** The linked file behind an artifact, as the local deployment reports it. */
const sourceBindingSchema = z.object({
  lastVerifiedAt: z.string(),
  path: z.string(),
  status: sourceFreshnessSchema,
});

const projectAccessSchema = z.enum(["open", "closed"]);
const projectSchema = z.object({
  access: projectAccessSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  creatorPrincipalId: z.string().nullable(),
  id: z.string(),
  installationId: z.string(),
  name: z.string(),
});
const projectAccessSummarySchema = z.object({
  access: projectAccessSchema,
  manages: z.boolean(),
  mayClose: z.boolean(),
  publicLinks: z.number(),
});
const projectPersonSchema = z.object({
  active: z.boolean(),
  addedAt: z.string(),
  memberId: z.string(),
  name: z.string(),
});
const projectCandidateSchema = z.object({
  email: z.string(),
  memberId: z.string(),
  name: z.string(),
});
const projectGitHistorySettingSchema = z.object({
  enabled: z.boolean(),
  projectId: z.string(),
  state: z.enum([
    "backfilling",
    "budget-limited",
    "degraded",
    "disabled",
    "ready",
    "waiting",
  ]),
});
const projectGitHistoryEstimateSchema = z.object({
  estimatedCopiedBytes: z.number().int().nonnegative(),
  estimatedPointerBytes: z.number().int().nonnegative(),
  notice: z.string(),
  operations: z.number().int().nonnegative(),
  projectId: z.string(),
  repositories: z.number().int().nonnegative(),
  versions: z.number().int().nonnegative(),
});

const artifactSchema = z.object({
  accessSetting: accessSettingSchema,
  createdAt: z.string(),
  ownerPrincipalId: z.string().nullable(),
  currentVersionId: z.string(),
  deletedAt: z.string().nullable(),
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
  reviewMode: reviewModeSchema.default("annotate"),
  tags: z.array(z.string()),
});

const manifestEntrySchema = z.object({
  disposition: z.enum(["attachment", "inline"]),
  mediaType: z.string(),
  path: z.string(),
  sha256: z.string(),
  size: z.number(),
});

const versionSchema = z.object({
  artifactId: z.string(),
  contentToken: z.string(),
  createdAt: z.string(),
  entryPath: z.string(),
  id: z.string(),
  manifestDigest: z.string(),
  number: z.number(),
  projectId: z.string(),
  publishedByPage: z.boolean(),
  publisherPrincipalId: z.string(),
  routingMode: z.enum(["static", "spa"]),
});

const manifestSchema = z.object({
  digest: z.string(),
  entries: z.array(manifestEntrySchema),
  entryPath: z.string(),
  routingMode: z.enum(["static", "spa"]),
});

const artifactVersionSchema = z.object({
  links: z.object({ review: z.url(), version: z.url() }),
  manifest: manifestSchema,
  version: versionSchema,
});

const artifactStateSchema = z.object({
  artifact: artifactSchema,
  links: z.object({ artifact: z.url(), version: z.url() }),
  replayed: z.boolean(),
  version: versionSchema,
});

const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

const noContentStatuses = new Set([204, 205]);

export type AccessSetting = z.infer<typeof accessSettingSchema>;
export type ReviewMode = z.infer<typeof reviewModeSchema>;
export type DeploymentCapabilities = z.infer<typeof deploymentCapabilitiesSchema>;
export type SourceFreshness = z.infer<typeof sourceFreshnessSchema>;
export type SourceBinding = z.infer<typeof sourceBindingSchema>;
export type PrincipalCapability = z.infer<typeof capabilitySchema>;
export type Principal = z.infer<typeof principalSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type WorkspaceChoices = z.infer<typeof workspaceChoicesSchema>;
export type AccessContext = z.infer<typeof accessContextSchema>;
export type MembershipRole = z.infer<typeof membershipRoleSchema>;
/** The role of a new person. An owner chooses another owner later. */
export type AssignedRole = Exclude<MembershipRole, "owner">;
export type IssuedInvitation = z.infer<typeof issuedInvitationSchema>;
export type WorkspaceInvitation = z.infer<typeof invitationSchema>;
export type Project = z.infer<typeof projectSchema>;
export type ProjectAccess = z.infer<typeof projectAccessSchema>;
export type ProjectAccessSummary = z.infer<typeof projectAccessSummarySchema>;
export type ProjectCandidate = z.infer<typeof projectCandidateSchema>;
export type ProjectPerson = z.infer<typeof projectPersonSchema>;
export type ProjectGitHistorySetting = z.infer<typeof projectGitHistorySettingSchema>;
export type ProjectGitHistoryEstimate = z.infer<typeof projectGitHistoryEstimateSchema>;
export type Artifact = z.infer<typeof artifactSchema>;
export type ManifestEntry = z.infer<typeof manifestEntrySchema>;
export type Version = z.infer<typeof versionSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;
export type ArtifactState = z.infer<typeof artifactStateSchema>;

const publicLinkItemSchema = z.object({
  artifact: artifactSchema,
  currentVersion: versionSchema,
  links: z.object({ public: z.url() }),
  /** False while the owner of the artifact has no access. */
  opensPublicly: z.boolean(),
  project: projectSchema,
});

const blockedLinkSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  blockedAt: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  source: z.enum(["administrator", "service"]),
});
const blockedLinkPageSchema = z.object({
  blockedLinks: z.array(blockedLinkSchema),
  nextCursor: z.string().nullable(),
});
const pageReportSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  createdAt: z.string(),
  currentVersionId: z.string(),
  details: z.string(),
  id: z.string(),
  projectId: z.string(),
  reason: z.enum(["copyright", "deception", "other", "personal_data"]),
});
/** One artifact that cannot have a public link. */
export type BlockedLink = z.infer<typeof blockedLinkSchema>;
/** What a visitor reported about a public page. */
export type PageReport = z.infer<typeof pageReportSchema>;

const publicLinkPageSchema = z.object({
  nextCursor: z.string().nullable(),
  publicLinks: z.array(publicLinkItemSchema),
});

const countSchema = z.number().int().nonnegative();
const statisticsSchema = z.object({
  lastViewedAt: z.string().nullable(),
  people: countSchema,
  publicViews: countSchema,
  reuses: countSchema,
  views: countSchema,
});
const visibleStatisticsSchema = z.object({
  statistics: statisticsSchema.nullable(),
  viewerActivity: z.boolean(),
  viewers: z.array(z.object({
    lastViewedAt: z.string(),
    name: z.string().nullable(),
  })).nullable(),
});
const listedStatisticsSchema = statisticsSchema.extend({
  artifactId: z.string(),
  name: z.string(),
  projectId: z.string(),
  projectName: z.string(),
});
const installationStatisticsSchema = z.object({
  artifacts: z.array(listedStatisticsSchema),
  incomplete: z.boolean(),
  viewerActivity: z.boolean(),
});
/** What the person can see about the use of one artifact. */
export type VisibleStatistics = z.infer<typeof visibleStatisticsSchema>;
/** The statistics of one artifact in the list of an administrator. */
export type ListedStatistics = z.infer<typeof listedStatisticsSchema>;
/** The statistics of each used artifact, and the setting for the names. */
export type InstallationStatistics = z.infer<typeof installationStatisticsSchema>;

const aiConnectionSchema = z.object({
  app: z.string(),
  firstConnectedAt: z.string(),
  lastConnectedAt: z.string(),
});
/** One AI app that used the server with the account of the person. */
export type AiConnection = z.infer<typeof aiConnectionSchema>;

const makePublicLinkPrivateItemSchema = z.object({
  artifactId: z.string(),
  expectedCurrentVersionId: z.string(),
  idempotencyKey: z.string(),
  projectId: z.string(),
});

const publicLinkMutationResultSchema = z.discriminatedUnion("status", [
  z.object({
    artifactId: z.string(),
    currentVersionId: z.string(),
    projectId: z.string(),
    replayed: z.boolean(),
    status: z.literal("made_private"),
  }),
  z.object({
    artifactId: z.string(),
    error: z.object({code: z.string(), message: z.string()}),
    expectedCurrentVersionId: z.string(),
    projectId: z.string(),
    retry: z.enum(["not_retryable", "refresh_current_version", "same_command"]),
    status: z.literal("failed"),
  }),
]);

const publicLinkMutationResponseSchema = z.object({
  results: z.array(publicLinkMutationResultSchema),
  summary: z.object({
    failed: z.number().int().nonnegative(),
    requested: z.number().int().positive(),
    succeeded: z.number().int().nonnegative(),
  }),
  warning: z.string(),
});

export type PublicLinkItem = z.infer<typeof publicLinkItemSchema>;
export type PublicLinkPage = z.infer<typeof publicLinkPageSchema>;
export type MakePublicLinkPrivateItem = z.infer<
  typeof makePublicLinkPrivateItemSchema
>;
export type PublicLinkMutationResult = z.infer<
  typeof publicLinkMutationResultSchema
>;
export type PublicLinkMutationResponse = z.infer<
  typeof publicLinkMutationResponseSchema
>;

export interface ArtifactPage {
  readonly artifacts: readonly {
    readonly artifact: Artifact;
    readonly commentCount: number;
    /** The description that the page declares. */
    readonly description: string | null;
    readonly folderId: string | null;
    /** The icon that an agent chose, or that the page declares. */
    readonly icon: ArtifactPicture | null;
    readonly links: {
      readonly artifact: string;
      readonly management: string;
    };
    readonly pinned: boolean;
    readonly versionCount: number;
  }[];
  readonly nextCursor: string | null;
}

export interface ArtifactDetails {
  readonly artifact: Artifact;
  readonly current: ArtifactVersion;
  readonly links: {
    readonly artifact: string;
    /** The artifact's own live origin; present only for a linked artifact. */
    readonly live?: string | undefined;
    readonly management: string;
  };
  /** Present only on a local deployment that linked this artifact to a file. */
  readonly sourceBinding?: SourceBinding | undefined;
}

export interface ArtifactAction {
  readonly action:
    | "capture"
    | "change_access"
    | "change_folder"
    | "change_review_mode"
    | "change_runtime"
    | "change_tags"
    | "change_template"
    | "comment_create"
    | "comment_delete"
    | "comment_reopen"
    | "comment_reply"
    | "comment_resolve"
    | "comment_update"
    | "delete"
    | "delete_runtime_document"
    | "link"
    | "publish"
    | "relink"
    | "restore";
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly byPage: boolean;
  readonly createdAt: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly versionId: string;
}

export interface ArtifactComparison {
  readonly added: readonly ManifestEntry[];
  readonly artifact: Artifact;
  readonly changed: readonly ComparedFile[];
  readonly from: Version;
  readonly links: { readonly from: string; readonly to: string };
  readonly removed: readonly ManifestEntry[];
  readonly renamed: readonly {
    readonly from: ManifestEntry;
    readonly to: ManifestEntry;
  }[];
  readonly to: Version;
  readonly unchangedCount: number;
}

export interface ComparedFile {
  readonly after: ManifestEntry;
  readonly before: ManifestEntry;
  readonly detail:
    | {
      readonly afterLineCount: number;
      readonly beforeLineCount: number;
      readonly change: {
        readonly after: readonly string[];
        readonly afterStartLine: number;
        readonly before: readonly string[];
        readonly beforeStartLine: number;
      } | null;
      readonly kind: "text";
    }
    | {
      readonly kind: "binary";
      readonly reason: "binary_or_invalid_utf8" | "text_limit_exceeded";
    };
  readonly links: { readonly after: string; readonly before: string };
}

const artifactPageSchema: z.ZodType<ArtifactPage> = z.object({
  artifacts: z.array(z.object({
    artifact: artifactSchema,
    commentCount: z.number().int().nonnegative(),
    description: z.string().nullable(),
    folderId: z.string().nullable(),
    icon: z.string().nullable().transform(iconFromText),
    links: z.object({ artifact: z.url(), management: z.url() }),
    pinned: z.boolean(),
    versionCount: z.number().int().positive(),
  })),
  nextCursor: z.string().nullable(),
});

const artifactDetailsSchema: z.ZodType<ArtifactDetails> = z.object({
  artifact: artifactSchema,
  current: artifactVersionSchema,
  links: z.object({
    artifact: z.url(),
    live: z.url().optional(),
    management: z.url(),
  }),
  sourceBinding: sourceBindingSchema.optional(),
});

/** The link and capture answer: a published version plus the binding it read. */
const linkedPublicationSchema = z.object({
  artifact: artifactSchema,
  links: z.object({
    artifact: z.url(),
    live: z.url().optional(),
    version: z.url(),
  }),
  replayed: z.boolean(),
  sourceBinding: sourceBindingSchema,
  version: versionSchema,
});

export type LinkedPublication = z.infer<typeof linkedPublicationSchema>;

const actionSchema: z.ZodType<ArtifactAction> = z.object({
  action: z.enum([
    "capture",
    "change_access",
    "change_folder",
    "change_review_mode",
    "change_runtime",
    "change_tags",
    "change_template",
    "comment_create",
    "comment_delete",
    "comment_reopen",
    "comment_reply",
    "comment_resolve",
    "comment_update",
    "delete",
    "delete_runtime_document",
    "link",
    "publish",
    "relink",
    "restore",
  ]),
  artifactId: z.string(),
  authorizedByPrincipalId: z.string().nullable(),
  byPage: z.boolean(),
  createdAt: z.string(),
  id: z.string(),
  idempotencyKey: z.string(),
  principalId: z.string(),
  projectId: z.string(),
  versionId: z.string(),
});

const comparedFileSchema: z.ZodType<ComparedFile> = z.object({
  after: manifestEntrySchema,
  before: manifestEntrySchema,
  detail: z.discriminatedUnion("kind", [
    z.object({
      afterLineCount: z.number(),
      beforeLineCount: z.number(),
      change: z.object({
        after: z.array(z.string()),
        afterStartLine: z.number(),
        before: z.array(z.string()),
        beforeStartLine: z.number(),
      }).nullable(),
      kind: z.literal("text"),
    }),
    z.object({
      kind: z.literal("binary"),
      reason: z.enum(["binary_or_invalid_utf8", "text_limit_exceeded"]),
    }),
  ]),
  links: z.object({ after: z.url(), before: z.url() }),
});

const comparisonSchema: z.ZodType<ArtifactComparison> = z.object({
  added: z.array(manifestEntrySchema),
  artifact: artifactSchema,
  changed: z.array(comparedFileSchema),
  from: versionSchema,
  links: z.object({ from: z.url(), to: z.url() }),
  removed: z.array(manifestEntrySchema),
  renamed: z.array(z.object({
    from: manifestEntrySchema,
    to: manifestEntrySchema,
  })),
  to: versionSchema,
  unchangedCount: z.number(),
});

const commentAnchorSchema = z.json();
const commentThreadStateSchema = z.enum(["open", "resolved"]);

const commentAuthorSchema = z.object({
  authorizedByPrincipalId: z.string().nullable(),
  displayName: z.string(),
  principalId: z.string(),
  principalKind: principalKindSchema,
}).transform((author) => ({...author, displayName: authorName(author.principalId, author.displayName)}));

const commentThreadSchema = z.object({
  anchor: commentAnchorSchema,
  artifactId: z.string(),
  author: commentAuthorSchema,
  body: z.string(),
  createdAt: z.string(),
  id: z.string(),
  links: z.object({ self: z.url(), version: z.url() }),
  path: z.string().nullable(),
  projectId: z.string(),
  replyCount: z.number(),
  resolvedAt: z.string().nullable(),
  resolvedBy: commentAuthorSchema.nullable(),
  state: commentThreadStateSchema,
  updatedAt: z.string(),
  versionId: z.string(),
});

const commentReplySchema = z.object({
  author: commentAuthorSchema,
  body: z.string(),
  createdAt: z.string(),
  id: z.string(),
  projectId: z.string(),
  threadId: z.string(),
  updatedAt: z.string(),
});

const commentThreadPageSchema = z.object({
  currentVersionId: z.string(),
  items: z.array(commentThreadSchema),
  nextCursor: z.string().nullable(),
});

const commentThreadDetailsSchema = z.object({
  replies: z.array(commentReplySchema),
  thread: commentThreadSchema,
});

const createdCommentThreadSchema = z.object({
  replayed: z.boolean(),
  thread: commentThreadSchema,
});

const createdCommentReplySchema = z.object({
  replayed: z.boolean(),
  reply: commentReplySchema,
});

/** Client-owned anchor JSON; Artifact Server stores and returns it unread. */
export type CommentAnchor = z.infer<typeof commentAnchorSchema>;
export type CommentThreadState = z.infer<typeof commentThreadStateSchema>;
export type CommentAuthor = z.infer<typeof commentAuthorSchema>;
export type CommentThread = z.infer<typeof commentThreadSchema>;
export type CommentReply = z.infer<typeof commentReplySchema>;
export type CommentThreadPage = z.infer<typeof commentThreadPageSchema>;
export type CommentThreadDetails = z.infer<typeof commentThreadDetailsSchema>;
export type CreatedCommentThread = z.infer<typeof createdCommentThreadSchema>;
export type CreatedCommentReply = z.infer<typeof createdCommentReplySchema>;

/** Every filter the comment listing route accepts, with null meaning unset. */
export interface CommentThreadQuery {
  readonly cursor: string | null;
  /** Dispatched-thread visibility; unset leaves the server's own exclusion. */
  readonly dispatched: DispatchedThreadFilter | null;
  readonly limit: number | null;
  readonly since: string | null;
  readonly state: CommentThreadState | null;
  readonly versionId: string | null;
}

/** One composed thread, ready to be created on one exact saved version. */
export interface CommentDraft {
  readonly anchor: CommentAnchor;
  readonly body: string;
  readonly mentions: readonly MentionInput[];
  /** One manifest entry path, or null to anchor the whole version. */
  readonly path: string | null;
}

/** One thread edit; omit a field to leave that part of the thread unchanged. */
export interface CommentThreadEdit {
  readonly anchor?: CommentAnchor;
  readonly body?: string;
  readonly state?: CommentThreadState;
}

const registeredAgentSchema = z.object({
  agentSessionId: z.string().nullable(),
  /** Derived from the agent's own claim polling; the poll is the heartbeat. */
  connected: z.boolean(),
  connectionKey: z.string(),
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string(),
  /** Open slug, matching the server (`registeredAgentKindPattern`): nothing branches on it. */
  kind: z.string(),
  lastSeenAt: z.string(),
  principalId: z.string(),
  workingDirectory: z.string(),
});

const agentDispatchStateSchema = z.enum([
  "addressed",
  "canceled",
  "claimed",
  "delivered",
  "failed",
  "queued",
]);

const agentDispatchSchema = z.object({
  addressedAt: z.string().nullable(),
  agentDisplayName: z.string(),
  agentId: z.string(),
  canceledAt: z.string().nullable(),
  claimedAt: z.string().nullable(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
  failedAt: z.string().nullable(),
  failureReason: z.string().nullable(),
  id: z.string(),
  idempotencyKey: z.string(),
  leaseExpiresAt: z.string().nullable(),
  note: z.string().nullable(),
  projectId: z.string(),
  sender: commentAuthorSchema,
  state: agentDispatchStateSchema,
  threadIds: z.array(z.string()),
  updatedAt: z.string(),
});

const agentDispatchPageSchema = z.object({
  items: z.array(agentDispatchSchema),
  nextCursor: z.string().nullable(),
});

const createdAgentDispatchSchema = z.object({
  dispatch: agentDispatchSchema,
  replayed: z.boolean(),
});

export type RegisteredAgent = z.infer<typeof registeredAgentSchema>;
export type AgentDispatchState = z.infer<typeof agentDispatchStateSchema>;
export type AgentDispatch = z.infer<typeof agentDispatchSchema>;
export type AgentDispatchPage = z.infer<typeof agentDispatchPageSchema>;
export type CreatedAgentDispatch = z.infer<typeof createdAgentDispatchSchema>;

/**
 * Whether a comment listing hides, includes, or shows only the threads an
 * active dispatch carries. Leaving it unset keeps the server default, which
 * hides them: that is what makes a send consumptive.
 */
export type DispatchedThreadFilter = "exclude" | "include" | "only";

/** One bundle of comment threads, sent to one agent as a single message. */
export interface AgentDispatchDraft {
  readonly agentId: string;
  readonly note: string | null;
  /** Ordered thread ids, all open and undispatched at send time. */
  readonly threadIds: readonly string[];
}

/** Every filter the dispatch listing route accepts, with null meaning unset. */
export interface AgentDispatchQuery {
  readonly agentId: string | null;
  readonly cursor: string | null;
  readonly limit: number | null;
  readonly state: AgentDispatchState | null;
}

const agentActivitySchema = z.enum(["disconnected", "idle", "working"]);
const agentBeaconSchema = z.enum(["thinking", "replying"]);

/** One error in the page of an artifact, for its owner and the agent. */
export interface ReportedPageError {
  readonly kind: "blocked" | "resource" | "script";
  readonly line: number | null;
  readonly message: string;
  /** The file that Review showed. */
  readonly path: string;
  readonly source: string | null;
}

/**
 * One registered agent with its derived presence. The activity fields ship
 * with the presence-capable server; they stay optional so a panel pointed at
 * an older deployment still renders liveness from `connected` alone.
 */
const agentPresenceSchema = z.object({
  activeDispatchId: z.string().nullable().optional(),
  activity: agentActivitySchema.optional(),
  agentSessionId: z.string().nullable(),
  beacon: agentBeaconSchema.nullable().optional(),
  capabilities: z.object({
    beacon: z.boolean(),
    evidence: z.enum(["channel", "mailbox", "native"]),
  }).optional(),
  /** Derived from the agent's own claim polling; the poll is the heartbeat. */
  connected: z.boolean(),
  connectionKey: z.string(),
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string(),
  /** A validated slug; display metadata only, nothing branches on it. */
  kind: z.string(),
  lastActivityAt: z.string().optional(),
  lastSeenAt: z.string(),
  principalId: z.string(),
  workingDirectory: z.string(),
});

export type AgentActivity = z.infer<typeof agentActivitySchema>;
export type AgentBeacon = z.infer<typeof agentBeaconSchema>;
/** One agent that can answer the questions of a page. */
const questionAgentSchema = z.object({
  displayName: z.string(),
  evidence: z.enum(["channel", "mailbox", "native"]),
  id: z.string(),
  workingDirectory: z.string(),
});

const pageQuestionSchema = z.object({
  answer: z.object({text: z.string(), value: z.json()}).nullable(),
  createdAt: z.string(),
  id: z.string(),
  reference: z.string().nullable(),
  state: z.enum(["answered", "canceled", "failed", "reading", "waiting"]),
  text: z.string(),
});

export type AgentPresence = z.infer<typeof agentPresenceSchema>;

/** What one bulk clear removed, and what an active send kept out of reach. */
const commentClearResultSchema = z.object({
  deleted: z.number().int().nonnegative(),
  skippedDispatched: z.number().int().nonnegative(),
});

export type CommentClearResult = z.infer<typeof commentClearResultSchema>;

const memberSchema = z.object({
  createdAt: z.string(),
  displayName: z.string().transform(personName),
  email: z.string(),
  id: z.string(),
  installationId: z.string(),
  role: membershipRoleSchema,
  status: z.enum(["active", "inactive"]),
  updatedAt: z.string(),
});

/** One member of the list. A person whom someone admitted did not enter yet. */
const listedMemberSchema = memberSchema.extend({signedIn: z.boolean()});

const apiKeySchema = z.object({
  authorizedByPrincipalId: z.string(),
  capabilities: z.array(capabilitySchema),
  createdAt: z.string(),
  expiresAt: z.string(),
  id: z.string(),
  installationId: z.string(),
  name: z.string(),
  prefix: z.string(),
  principalId: z.string(),
  principalKind: principalKindSchema,
  revokedAt: z.string().nullable(),
  rotatedFromId: z.string().nullable(),
});

export type InstallationMember = z.infer<typeof memberSchema>;
export type ManagedApiKey = z.infer<typeof apiKeySchema>;

const issuedKeySchema = z.object({
  apiKey: apiKeySchema,
  token: z.string(),
});

export type IssuedApiKey = z.infer<typeof issuedKeySchema>;

const runtimeAccessSchema = z.object({
  read: z.enum(["public", "member", "manager"]),
  write: z.enum(["member", "author", "manager"]),
});

const runtimeDataSchema = z.object({
  collections: z.record(z.string(), runtimeAccessSchema),
  personal: z.boolean().default(false),
});

/** What a version 2 declaration asks for. Version 1 has data only. */
const runtimeCapabilitiesSchema = z.object({
  comments: z.object({}).optional(),
  device: z.object({use: z.array(z.enum(deviceUses))}).optional(),
  downloads: z.object({}).optional(),
  files: runtimeAccessSchema.optional(),
  interface: z.object({hide: z.array(z.enum(pagePanels))}).optional(),
  presence: z.object({
    agent: z.literal(true).optional(),
    topics: z.array(z.string()),
  }).optional(),
  profile: z.object({email: z.boolean()}).optional(),
  projectFiles: z.object({artifacts: z.array(z.string())}).optional(),
  publish: z.object({}).optional(),
  questions: z.object({}).optional(),
});

const uploadPlanSchema = z.object({
  files: z.tuple([z.object({uploadUrl: z.url()})]),
  uploadId: z.string(),
});
const publishedArtifactSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}),
});

/** The declaration of a page that this application publishes. */
interface RuntimeRequest {
  readonly capabilities: {
    readonly interface: {readonly hide: readonly PagePanel[]};
  };
  readonly data: {
    readonly collections: Readonly<Record<string, {readonly read: "member"; readonly write: "member"}>>;
    readonly personal: boolean;
  };
  readonly version: 2;
}

const artifactRuntimeSchema = z.object({
  consent: z.enum(["granted", "not_required", "refused", "required"]),
  declaration: z.object({
    capabilities: runtimeCapabilitiesSchema.default({}),
    data: runtimeDataSchema,
  }).nullable(),
  declarationHash: z.string().nullable(),
  emailGranted: z.boolean(),
  /** The declared artifacts that this person can read, and the number of the others. */
  projectFiles: z.object({
    artifacts: z.array(z.object({artifactId: z.string(), name: z.string()})),
    otherCount: z.number(),
  }).nullable().default(null),
  viewer: z.object({
    manager: z.boolean(),
    visitorId: z.string().nullable(),
  }),
});

/** The runtime declaration of an artifact, and the answer of this person. */
export type ArtifactRuntime = z.infer<typeof artifactRuntimeSchema>;
export type RuntimeCapabilities = z.infer<typeof runtimeCapabilitiesSchema>;
export type RuntimeAccess = z.infer<typeof runtimeAccessSchema>;

const projectFileSchema = z.object({
  mediaType: z.string(),
  path: z.string(),
  sha256: z.string(),
  size: z.number(),
});
const projectFileListSchema = z.object({
  files: z.array(projectFileSchema),
  name: z.string(),
  number: z.number(),
  versionId: z.string(),
});
const projectFilePartSchema = projectFileSchema.omit({path: true}).extend({
  base64: z.base64(),
  nextOffset: z.number().nullable(),
  offset: z.number(),
  versionId: z.string(),
}).transform(({base64, ...part}) => ({
  ...part,
  content: new Blob(
    [Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))],
    {type: part.mediaType},
  ),
}));

const personSchema = z.object({name: z.string(), visitorId: z.string()});
const selfSchema = personSchema.extend({
  email: z.string().optional(),
  role: z.enum(["manager", "member"]),
});
const peopleSchema = z.object({people: z.array(personSchema)});

const documentSchema = z.object({
  author: z.string(),
  collection: z.string(),
  createdAt: z.string(),
  id: z.string(),
  revision: z.number(),
  updatedAt: z.string(),
  // The server validated the value. A schema for JSON would drop a `__proto__`
  // member and recurse into any depth.
  value: z.custom<DocumentValue>((value) => value !== undefined),
});

/** One shared document that a page keeps. */
export type StoredRecord = z.infer<typeof documentSchema>;

const documentReachSchema = z.enum(["any", "none", "own"]);
const storedDataSchema = z.object({
  collections: z.array(z.object({
    collection: z.string(),
    /** False if the page no longer declares the collection. */
    declared: z.boolean(),
    delete: documentReachSchema,
    documentCount: z.number(),
    write: documentReachSchema,
  })),
  visitorId: z.string().nullable(),
});
/** The shared data of an artifact, for a person who manages it. */
export type StoredData = z.infer<typeof storedDataSchema>;

const fileSchema = z.object({
  author: z.string(),
  createdAt: z.string(),
  id: z.string(),
  mediaType: z.string(),
  name: z.string(),
  sha256: z.string(),
  size: z.number(),
});

const dataChangesSchema = z.object({
  collections: z.array(z.object({
    collection: z.string(),
    scope: z.enum(["personal", "shared"]),
  })).nullable(),
  presence: z.object({
    cursor: z.string(),
    events: z.array(z.object({
      page: z.string(),
      topic: z.string(),
      value: z.custom<JsonValue>((value) => value !== undefined),
      visitorId: z.string(),
    })),
    people: z.array(z.object({
      name: z.string().optional(),
      state: z.custom<DocumentValue>((value) => value !== undefined),
      visitorId: z.string(),
    })).nullable(),
  }).optional(),
  revision: z.number(),
});

/** How long the server keeps a request open until a change. */
const changeWaitSeconds = 25;

/** Selects the artifact whose documents and files a page uses. */
export interface PageDataTarget {
  readonly artifactId: string;
  /** Apply the rules of a member. Null applies the role of the person. */
  readonly asRole: "member" | null;
  readonly projectId: string;
}

/** Selects one collection of an artifact. */
export interface CollectionTarget extends PageDataTarget {
  readonly collection: string;
  readonly scope: "personal" | "shared";
}

/** Selects one document of an artifact. */
export interface DocumentTarget extends CollectionTarget {
  readonly documentId: string;
}

/** Selects the artifact whose stored data a manager sees. */
export type StoredDataTarget = Pick<PageDataTarget, "artifactId" | "projectId">;

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

function readCsrfToken(): string {
  for (const candidate of document.cookie.split(";")) {
    const [rawName, ...rawValue] = candidate.trim().split("=");
    if (
      rawName === "artifact_csrf"
      || rawName === "__Host-artifact_csrf"
    ) {
      return decodeURIComponent(rawValue.join("="));
    }
  }
  throw new ApiError(
    "CSRF_TOKEN_MISSING",
    "Your browser session cannot authorize changes. Sign in again.",
    403,
  );
}

async function parseFailure(response: Response): Promise<ApiError> {
  try {
    const parsed = apiErrorBodySchema.safeParse(await response.json());
    if (parsed.success) {
      return new ApiError(
        parsed.data.error.code,
        parsed.data.error.message,
        response.status,
      );
    }
  } catch {
    return new ApiError(
      "INVALID_ERROR_RESPONSE",
      "Artifact Lib returned an unreadable error response.",
      response.status,
    );
  }
  return new ApiError(
    "UNEXPECTED_ERROR_RESPONSE",
    "Artifact Lib could not complete the request.",
    response.status,
  );
}

function mutationHeaders(idempotencyKey?: string): Headers {
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-CSRF-Token": readCsrfToken(),
  });
  if (idempotencyKey !== undefined) {
    headers.set("Idempotency-Key", idempotencyKey);
  }
  return headers;
}

async function request<T>(
  schema: z.ZodType<T>,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
  });
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
  if (noContentStatuses.has(response.status)) {
    throw new ApiError(
      "EMPTY_RESPONSE",
      "Artifact Lib returned no response data.",
      response.status,
    );
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ApiError(
      "INVALID_SUCCESS_RESPONSE",
      "Artifact Lib returned data that does not match the expected contract.",
      response.status,
    );
  }
  return parsed.data;
}

/** Send a change whose answer this application does not need. */
async function requestNoResult(path: string, init: RequestInit): Promise<void> {
  const response = await fetch(path, {...init, credentials: "same-origin"});
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
}

async function requestText(path: string): Promise<string> {
  const response = await fetch(path, { credentials: "same-origin" });
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
  return await response.text();
}

/** Read a file, or only its first bytes if it is longer than the maximum. */
async function requestFirstBytes(path: string, maximumBytes: number): Promise<Uint8Array> {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {Range: `bytes=0-${maximumBytes - 1}`},
  });
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
  // A server can ignore the range and send the complete file.
  return new Uint8Array(await response.arrayBuffer()).subarray(0, maximumBytes);
}

async function requestHead(path: string): Promise<void> {
  const response = await fetch(path, {
    credentials: "same-origin",
    method: "HEAD",
  });
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
}

async function requestNoContent(path: string, init: RequestInit): Promise<void> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
  });
  notifySessionExpiry(response);
  if (!response.ok) throw await parseFailure(response);
  if (!noContentStatuses.has(response.status)) {
    throw new ApiError(
      "UNEXPECTED_RESPONSE",
      "Artifact Lib returned unexpected response data.",
      response.status,
    );
  }
}

function projectFilesPath(artifactId: string, sourceId: string): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/project-files/${encodeURIComponent(sourceId)}`;
}

function questionsPath(artifactId: string): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/page-questions`;
}

function filesPath(artifactId: string): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/files`;
}

function projectQuery(projectId: string): string {
  return `projectId=${encodeURIComponent(projectId)}`;
}

function folderPath(projectId: string, folderId?: string): string {
  const folders = `/api/v1/projects/${encodeURIComponent(projectId)}/folders`;
  return folderId === undefined
    ? folders
    : `${folders}/${encodeURIComponent(folderId)}`;
}

function collectionPath({artifactId, collection, scope}: CollectionTarget): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/data/${scope}/${collection.split("/").map(encodeURIComponent).join("/")}`;
}

function dataQuery({asRole, projectId}: PageDataTarget): string {
  return asRole === null
    ? projectQuery(projectId)
    : `${projectQuery(projectId)}&asRole=${asRole}`;
}

function documentUrl(target: DocumentTarget): string {
  return `${collectionPath(target)}/${encodeURIComponent(target.documentId)}?${dataQuery(target)}`;
}

function storedDataPath(artifactId: string): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/stored-data`;
}

function storedRecordUrl(
  {artifactId, projectId}: StoredDataTarget,
  {collection, id}: Pick<StoredRecord, "collection" | "id">,
): string {
  return `${storedDataPath(artifactId)}/records?${new URLSearchParams({collection, documentId: id, projectId})}`;
}

function versionAssetUrl(
  route: "file" | "media",
  projectId: string,
  artifactId: string,
  versionId: string,
  path: string,
): string {
  return `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}/${route}?${new URLSearchParams({
    path,
    projectId,
  })}`;
}

function notifySessionExpiry(response: Response): void {
  if (response.status === 401) {
    window.dispatchEvent(new Event("artifact-session-expired"));
  }
}

export const api = {
  accessContext: () => request(accessContextSchema, "/auth/context"),
  localOwnerSession: () => requestNoContent("/auth/local-owner", {
    method: "POST",
  }),
  session: () => request(sessionSchema, "/api/v1/session"),
  /** The workspaces of the person. Only the workspace service has them. */
  workspaces: () => request(workspaceChoicesSchema, "/api/v1/workspaces"),
  logout: async () => {
    await requestNoContent("/api/v1/session/logout", {
      headers: mutationHeaders(),
      method: "POST",
    });
    // Drafts and other departing-principal state listen for this.
    window.dispatchEvent(new Event("artifact-session-logout"));
  },
  /** Count that this person opened the artifact. */
  recordView: (projectId: string, artifactId: string) => requestNoContent(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/views?${projectQuery(projectId)}`,
    {headers: mutationHeaders(), method: "POST"},
  ),
  statistics: (projectId: string, artifactId: string) => request(
    visibleStatisticsSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/statistics?${projectQuery(projectId)}`,
  ),
  /** How the screens look. It needs no login. */
  appearance: () => request(appearanceSchema, "/api/v1/appearance"),
  /** Change the theme, the brand color, or both, for everyone. Null uses the default. */
  setAppearance: (look: Partial<AppearanceSettings["chosen"]>) => request(
    appearanceSchema,
    "/api/v1/appearance",
    {body: JSON.stringify(look), headers: mutationHeaders(), method: "PUT"},
  ),
  /** Replace the logo of one mode for everyone. Null removes it. */
  setAppearanceLogo: (mode: "dark" | "light", image: Blob | null) => request(
    appearanceSchema,
    `/api/v1/appearance/logos/${mode}`,
    image === null
      ? {headers: mutationHeaders(), method: "DELETE"}
      : {
        body: image,
        headers: {"Content-Type": "application/octet-stream", "X-CSRF-Token": readCsrfToken()},
        method: "PUT",
      },
  ),
  /** The AI apps that the person connected. */
  aiConnections: () => request(
    z.object({connections: z.array(aiConnectionSchema)}),
    "/api/v1/ai-connections",
  ),
  installationStatistics: () => request(
    installationStatisticsSchema,
    "/api/v1/administration/statistics",
  ),
  /** Show or hide who opened an artifact, for all owners. */
  setViewerActivity: (viewerActivity: boolean) => request(
    z.object({viewerActivity: z.boolean()}),
    "/api/v1/administration/statistics",
    {body: JSON.stringify({viewerActivity}), headers: mutationHeaders(), method: "PUT"},
  ),
  publicLinks: (cursor: string | null) => {
    const query = new URLSearchParams({ limit: "25" });
    if (cursor !== null) query.set("cursor", cursor);
    return request(
      publicLinkPageSchema,
      `/api/v1/administration/public-links?${query}`,
    );
  },
  makePublicLinksPrivate: (
    items: readonly MakePublicLinkPrivateItem[],
    block: boolean,
  ) => request(
    publicLinkMutationResponseSchema,
    "/api/v1/administration/public-links/make-private",
    {
      body: JSON.stringify({ block, items }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  blockedLinks: (cursor: string | null) => {
    const query = new URLSearchParams({ limit: "25" });
    if (cursor !== null) query.set("cursor", cursor);
    return request(
      blockedLinkPageSchema,
      `/api/v1/administration/public-links/blocked?${query}`,
    );
  },
  unblockLink: ({ artifactId, projectId }: BlockedLink) => requestNoContent(
    "/api/v1/administration/public-links/unblock",
    {
      body: JSON.stringify({ artifactId, projectId }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  /** The reports of visitors. Only the workspace service has them. */
  pageReports: () => request(
    z.object({ reports: z.array(pageReportSchema) }),
    "/api/v1/public-link-reports",
  ).then(({ reports }) => reports),
  dismissPageReport: (reportId: string) => requestNoContent(
    `/api/v1/public-link-reports/${encodeURIComponent(reportId)}/dismiss`,
    { headers: mutationHeaders(), method: "POST" },
  ),
  projects: () => request(
    z.object({ projects: z.array(projectSchema) }),
    "/api/v1/projects",
  ).then(({ projects }) => projects),
  createProject: (name: string, access: ProjectAccess) => request(
    z.object({ project: projectSchema }),
    "/api/v1/projects",
    {
      body: JSON.stringify({ access, name }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ).then(({ project }) => project),
  renameProject: (projectId: string, name: string) => request(
    z.object({ project: projectSchema }),
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    {
      body: JSON.stringify({ name }),
      headers: mutationHeaders(),
      method: "PATCH",
    },
  ).then(({ project }) => project),
  archiveProject: (projectId: string) => request(
    z.object({ project: projectSchema }),
    `/api/v1/projects/${encodeURIComponent(projectId)}/archive`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ project }) => project),
  unarchiveProject: (projectId: string) => request(
    z.object({ project: projectSchema }),
    `/api/v1/projects/${encodeURIComponent(projectId)}/unarchive`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ project }) => project),
  projectAccess: (projectId: string) => request(
    projectAccessSummarySchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/access`,
  ),
  setProjectAccess: (projectId: string, access: ProjectAccess) => request(
    z.object({project: projectSchema}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/access`,
    {body: JSON.stringify({access}), headers: mutationHeaders(), method: "PUT"},
  ).then(({project}) => project),
  projectPeople: (projectId: string) => request(
    z.object({people: z.array(projectPersonSchema)}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/people`,
  ).then(({people}) => people),
  /** Find members that a person can add to a project. */
  findProjectMembers: (projectId: string, text: string) => request(
    z.object({members: z.array(projectCandidateSchema)}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/people/find`,
    {body: JSON.stringify({text}), headers: mutationHeaders(), method: "POST"},
  ).then(({members}) => members),
  addProjectPerson: (projectId: string, memberId: string) => request(
    z.object({people: z.array(projectPersonSchema)}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(memberId)}`,
    {headers: mutationHeaders(), method: "PUT"},
  ).then(({people}) => people),
  removeProjectPerson: (projectId: string, memberId: string) => requestNoContent(
    `/api/v1/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(memberId)}`,
    {headers: mutationHeaders(), method: "DELETE"},
  ),
  projectGitHistory: (projectId: string) => request(
    z.object({gitHistory: projectGitHistorySettingSchema}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/git-history`,
  ).then(({gitHistory}) => gitHistory),
  estimateProjectGitHistory: (projectId: string) => request(
    z.object({estimate: projectGitHistoryEstimateSchema}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/git-history/estimate`,
    {headers: mutationHeaders(), method: "POST"},
  ).then(({estimate}) => estimate),
  setProjectGitHistory: (projectId: string, enabled: boolean) => request(
    z.object({gitHistory: projectGitHistorySettingSchema}),
    `/api/v1/projects/${encodeURIComponent(projectId)}/git-history`,
    {
      body: JSON.stringify(enabled
        ? {confirmEstimate: true, enabled: true}
        : {enabled: false}),
      headers: mutationHeaders(),
      method: "PUT",
    },
  ).then(({gitHistory}) => gitHistory),
  artifacts: (
    projectId: string,
    cursor: string | null,
    tags: readonly string[],
    search = "",
    options: {
      readonly comments?: "all" | "with" | "without";
      readonly folderId?: string | null;
      readonly pinned?: boolean;
      readonly sort?: "comments" | "newest";
    } = {},
  ) => {
    const query = new URLSearchParams({ limit: "25", projectId });
    query.set("comments", options.comments ?? "all");
    query.set("sort", options.sort ?? "newest");
    if (cursor !== null) query.set("cursor", cursor);
    for (const tag of tags) query.append("tag", tag);
    if (search.trim() !== "") query.set("search", search.trim());
    if (options.folderId !== undefined && options.folderId !== null) {
      query.set("folderId", options.folderId);
    }
    if (options.pinned === true) query.set("pinned", "true");
    return request(artifactPageSchema, `/api/v1/artifacts?${query}`);
  },
  folders: (projectId: string) => request(
    z.object({folders: z.array(listedFolderSchema)}),
    folderPath(projectId),
  ).then(({folders}) => folders),
  createFolder: (projectId: string, name: string) => request(
    folderEnvelopeSchema,
    folderPath(projectId),
    {body: JSON.stringify({name}), headers: mutationHeaders(), method: "POST"},
  ).then(({folder}) => folder),
  renameFolder: (projectId: string, folderId: string, name: string) => request(
    folderEnvelopeSchema,
    folderPath(projectId, folderId),
    {body: JSON.stringify({name}), headers: mutationHeaders(), method: "PATCH"},
  ).then(({folder}) => folder),
  deleteFolder: (projectId: string, folderId: string) => requestNoContent(
    folderPath(projectId, folderId),
    {headers: mutationHeaders(), method: "DELETE"},
  ),
  placement: (projectId: string, artifactId: string) => request(
    placementSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/library?${projectQuery(projectId)}`,
  ),
  /** Change the name of one artifact, and answer the stored name. */
  renameArtifact: (projectId: string, artifactId: string, name: string) => request(
    z.object({artifactId: z.string(), name: z.string()}),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/name?${projectQuery(projectId)}`,
    {body: JSON.stringify({name}), headers: mutationHeaders(), method: "PUT"},
  ).then((renamed) => renamed.name),
  setFolder: (projectId: string, artifactId: string, folderId: string | null) => request(
    placementSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/folder?${projectQuery(projectId)}`,
    {body: JSON.stringify({folderId}), headers: mutationHeaders(), method: "PUT"},
  ),
  setPinned: (projectId: string, artifactId: string, pinned: boolean) => request(
    placementSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/pin?${projectQuery(projectId)}`,
    {body: JSON.stringify({pinned}), headers: mutationHeaders(), method: "PUT"},
  ),
  artifact: (projectId: string, artifactId: string) => request(
    artifactDetailsSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}?${projectQuery(projectId)}`,
  ),
  versions: (projectId: string, artifactId: string) => request(
    z.object({
      artifactId: z.string(),
      versions: z.array(z.object({
        links: z.object({ review: z.url(), version: z.url() }),
        version: versionSchema,
      })),
    }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions?${projectQuery(projectId)}`,
  ).then(({ versions }) => versions),
  version: (projectId: string, artifactId: string, versionId: string) => request(
    artifactVersionSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}?${projectQuery(projectId)}`,
  ),
  actions: (projectId: string, artifactId: string, cursor: string | null) => {
    const query = new URLSearchParams({ limit: "50", projectId });
    if (cursor !== null) query.set("cursor", cursor);
    return request(
      z.object({
        actions: z.array(actionSchema),
        nextCursor: z.string().nullable(),
      }),
      `/api/v1/artifacts/${encodeURIComponent(artifactId)}/actions?${query}`,
    );
  },
  comparison: (
    projectId: string,
    artifactId: string,
    fromVersionId: string,
    toVersionId: string,
  ) => request(
    comparisonSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comparisons?${new URLSearchParams({
      fromVersionId,
      projectId,
      toVersionId,
    })}`,
  ),
  restore: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    versionId: string,
    idempotencyKey: string,
  ) => request(
    artifactStateSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/restore?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ expectedCurrentVersionId, versionId }),
      headers: mutationHeaders(idempotencyKey),
      method: "POST",
    },
  ),
  changeAccess: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    expectedAccessSetting: AccessSetting,
    accessSetting: AccessSetting,
    idempotencyKey: string,
  ) => request(
    artifactStateSchema.extend({ warning: z.string().nullable() }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/access?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ accessSetting, expectedAccessSetting, expectedCurrentVersionId }),
      headers: mutationHeaders(idempotencyKey),
      method: "PATCH",
    },
  ),
  /** Hand one artifact to another active member. Administrators only. */
  transferOwnership: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    ownerPrincipalId: string,
    idempotencyKey: string,
  ) => request(
    artifactStateSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/owner?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ expectedCurrentVersionId, ownerPrincipalId }),
      headers: mutationHeaders(idempotencyKey),
      method: "PUT",
    },
  ),
  changeTags: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    tags: readonly string[],
    idempotencyKey: string,
  ) => request(
    artifactStateSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/tags?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ expectedCurrentVersionId, tags }),
      headers: mutationHeaders(idempotencyKey),
      method: "PATCH",
    },
  ),
  deleteArtifact: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    idempotencyKey: string,
  ) => request(
    z.object({
      artifact: artifactSchema.extend({ deletedAt: z.string() }),
      replayed: z.boolean(),
      retainedVersionCount: z.number(),
    }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ expectedCurrentVersionId }),
      headers: mutationHeaders(idempotencyKey),
      method: "DELETE",
    },
  ),
  /**
   * Save the linked file's current bytes as a new immutable version. Capturing
   * a binding that is already in sync replays the current version instead of
   * committing a second identical one.
   */
  captureArtifact: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    idempotencyKey: string,
  ) => request(
    linkedPublicationSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/capture?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ expectedCurrentVersionId }),
      headers: mutationHeaders(idempotencyKey),
      method: "POST",
    },
  ),
  /**
   * Enter the artifact's live origin: the answer is a one-use bootstrap URL
   * that exchanges itself for the content cookie, exactly like a version's
   * content session, and then streams the file's current bytes.
   */
  liveSession: (projectId: string, artifactId: string) => request(
    z.object({ bootstrapUrl: z.url(), expiresAt: z.string() }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/live-sessions?${projectQuery(projectId)}`,
    { headers: mutationHeaders(), method: "POST" },
  ),
  contentSession: (
    projectId: string,
    artifactId: string,
    versionId?: string,
    path?: string,
  ) => {
    const versionPath = versionId === undefined
      ? ""
      : `/versions/${encodeURIComponent(versionId)}`;
    const query = new URLSearchParams({ projectId });
    if (path !== undefined) query.set("path", path);
    return request(
      z.object({
        bootstrapUrl: z.url(),
        expiresAt: z.string(),
        versionId: z.string(),
      }),
      `/api/v1/artifacts/${encodeURIComponent(artifactId)}${versionPath}/content-sessions?${query}`,
      { headers: mutationHeaders(), method: "POST" },
    );
  },
  previewLease: (
    projectId: string,
    artifactId: string,
    versionId: string,
  ) => request(
    z.object({
      baseUrl: z.url(),
      expiresAt: z.string(),
      versionId: z.string(),
    }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}/preview-leases?${projectQuery(projectId)}`,
    {headers: mutationHeaders(), method: "POST"},
  ),
  versionFile: (
    projectId: string,
    artifactId: string,
    versionId: string,
    path: string,
  ) => requestText(versionAssetUrl(
    "file",
    projectId,
    artifactId,
    versionId,
    path,
  )),
  versionFileStart: (
    projectId: string,
    artifactId: string,
    versionId: string,
    path: string,
    maximumBytes: number,
  ) => requestFirstBytes(
    versionAssetUrl("file", projectId, artifactId, versionId, path),
    maximumBytes,
  ),
  versionFileUrl: (
    projectId: string,
    artifactId: string,
    versionId: string,
    path: string,
  ) => versionAssetUrl("file", projectId, artifactId, versionId, path),
  versionArchiveUrl: (
    projectId: string,
    artifactId: string,
    versionId: string,
  ) => `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}/archive?${projectQuery(projectId)}`,
  versionMediaUrl: (
    projectId: string,
    artifactId: string,
    versionId: string,
    path: string,
  ) => versionAssetUrl("media", projectId, artifactId, versionId, path),
  probeVersionMedia: (
    projectId: string,
    artifactId: string,
    versionId: string,
    path: string,
  ) => requestHead(versionAssetUrl(
    "media",
    projectId,
    artifactId,
    versionId,
    path,
  )),
  comments: (
    projectId: string,
    artifactId: string,
    query: CommentThreadQuery,
  ) => {
    const search = new URLSearchParams({ projectId });
    if (query.cursor !== null) search.set("cursor", query.cursor);
    if (query.dispatched !== null) search.set("dispatched", query.dispatched);
    if (query.limit !== null) search.set("limit", String(query.limit));
    if (query.since !== null) search.set("since", query.since);
    if (query.state !== null) search.set("state", query.state);
    if (query.versionId !== null) search.set("versionId", query.versionId);
    return request(
      commentThreadPageSchema,
      `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments?${search}`,
    );
  },
  comment: (projectId: string, artifactId: string, threadId: string) => request(
    commentThreadDetailsSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}?${projectQuery(projectId)}`,
  ),
  createComment: (
    projectId: string,
    artifactId: string,
    versionId: string,
    draft: CommentDraft,
    idempotencyKey: string,
  ) => request(
    createdCommentThreadSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}/comments?${projectQuery(projectId)}`,
    {
      body: JSON.stringify(
        draft.path === null
          ? { anchor: draft.anchor, body: draft.body, mentions: draft.mentions }
          : draft,
      ),
      headers: mutationHeaders(idempotencyKey),
      method: "POST",
    },
  ),
  updateComment: (
    projectId: string,
    artifactId: string,
    threadId: string,
    edit: CommentThreadEdit,
  ) => request(
    z.object({ thread: commentThreadSchema }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}?${projectQuery(projectId)}`,
    {
      body: JSON.stringify(edit),
      headers: mutationHeaders(),
      method: "PATCH",
    },
  ).then(({ thread }) => thread),
  deleteComment: (projectId: string, artifactId: string, threadId: string) =>
    requestNoContent(
      `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}?${projectQuery(projectId)}`,
      { headers: mutationHeaders(), method: "DELETE" },
    ),
  createCommentReply: (
    projectId: string,
    artifactId: string,
    threadId: string,
    body: string,
    idempotencyKey: string,
    mentions: readonly MentionInput[],
  ) => request(
    createdCommentReplySchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}/replies?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ body, mentions }),
      headers: mutationHeaders(idempotencyKey),
      method: "POST",
    },
  ),
  updateCommentReply: (
    projectId: string,
    artifactId: string,
    threadId: string,
    replyId: string,
    body: string,
    mentions: readonly MentionInput[],
  ) => request(
    z.object({ reply: commentReplySchema }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}/replies/${encodeURIComponent(replyId)}?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({ body, mentions }),
      headers: mutationHeaders(),
      method: "PATCH",
    },
  ).then(({ reply }) => reply),
  deleteCommentReply: (
    projectId: string,
    artifactId: string,
    threadId: string,
    replyId: string,
  ) => requestNoContent(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(threadId)}/replies/${encodeURIComponent(replyId)}?${projectQuery(projectId)}`,
    { headers: mutationHeaders(), method: "DELETE" },
  ),
  /** Who and what the comments of an artifact mention. */
  commentMentions: (projectId: string, artifactId: string) => request(
    z.object({ mentions: z.array(artifactMentionSchema) }),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comment-mentions?${projectQuery(projectId)}`,
  ).then(({ mentions }) => mentions),
  /** Find who a comment can mention, by a part of a name or by a text that starts with it. */
  findMentionCandidates: (projectId: string, artifactId: string, text: string) => request(
    mentionCandidatesSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/comment-mentions/find?${projectQuery(projectId)}`,
    { body: JSON.stringify({ text }), headers: mutationHeaders(), method: "POST" },
  ),
  ownMentions: () => request(ownMentionsSchema, "/api/v1/mentions"),
  /** Mark one comment that mentions the person as read, or each of them. */
  readOwnMentions: (commentId: string | null) => request(
    ownMentionsSchema,
    "/api/v1/mentions/read",
    { body: JSON.stringify({ commentId }), headers: mutationHeaders(), method: "POST" },
  ),
  agents: () => request(
    z.object({ items: z.array(registeredAgentSchema) }),
    "/api/v1/agents",
  ).then(({ items }) => items),
  agentDispatches: (projectId: string, query: AgentDispatchQuery) => {
    const search = new URLSearchParams({ projectId });
    if (query.agentId !== null) search.set("agentId", query.agentId);
    if (query.cursor !== null) search.set("cursor", query.cursor);
    if (query.limit !== null) search.set("limit", String(query.limit));
    if (query.state !== null) search.set("state", query.state);
    return request(agentDispatchPageSchema, `/api/v1/agent-dispatches?${search}`);
  },
  createAgentDispatch: (
    projectId: string,
    draft: AgentDispatchDraft,
    idempotencyKey: string,
  ) => request(
    createdAgentDispatchSchema,
    `/api/v1/agent-dispatches?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({
        agentId: draft.agentId,
        note: draft.note,
        threadIds: draft.threadIds,
      }),
      headers: mutationHeaders(idempotencyKey),
      method: "POST",
    },
  ),
  cancelAgentDispatch: (projectId: string, dispatchId: string) => request(
    z.object({ dispatch: agentDispatchSchema }),
    `/api/v1/agent-dispatches/${encodeURIComponent(dispatchId)}/cancel?${projectQuery(projectId)}`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ dispatch }) => dispatch),
  /** The account of the person who reads. */
  ownAccount: () => request(
    z.object({ membership: ownAccountSchema }),
    "/api/v1/membership",
  ).then(({ membership }) => membership),
  /** The owners and admins, whom a member can ask. */
  administrators: () => request(
    z.object({ administrators: z.array(listedAdministratorSchema) }),
    "/api/v1/administrators",
  ).then(({ administrators }) => administrators),
  members: () => request(
    z.object({
      members: z.array(listedMemberSchema),
      membershipSource: z.enum(["administrators", "issuer-groups"]),
    }),
    "/api/v1/members",
  ),
  admitMember: (
    displayName: string,
    email: string,
    role: AssignedRole,
  ) => request(
    z.object({ member: memberSchema }),
    "/api/v1/members",
    {
      body: JSON.stringify({ displayName, email, role }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ).then(({ member }) => member),
  /** The invitations of the workspace. Only the workspace service has them. */
  invitations: () => request(
    z.object({ invitations: z.array(invitationSchema) }),
    "/api/v1/invitations",
  ).then(({ invitations }) => invitations),
  invite: (email: string, role: AssignedRole) => request(
    issuedInvitationSchema,
    "/api/v1/invitations",
    {
      body: JSON.stringify({ email, role }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  cancelInvitation: (invitationId: string) => requestNoContent(
    `/api/v1/invitations/${encodeURIComponent(invitationId)}/cancel`,
    { headers: mutationHeaders(), method: "POST" },
  ),
  deactivateMember: (memberId: string) => request(
    z.object({ member: memberSchema }),
    `/api/v1/members/${encodeURIComponent(memberId)}/deactivate`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ member }) => member),
  activateMember: (memberId: string) => request(
    z.object({ member: memberSchema }),
    `/api/v1/members/${encodeURIComponent(memberId)}/activate`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ member }) => member),
  updateMemberDisplayName: (memberId: string, displayName: string) => request(
    z.object({ member: memberSchema }),
    `/api/v1/members/${encodeURIComponent(memberId)}`,
    {
      body: JSON.stringify({ displayName }),
      headers: mutationHeaders(),
      method: "PATCH",
    },
  ).then(({ member }) => member),
  setMemberRole: (memberId: string, role: MembershipRole) => request(
    z.object({ member: memberSchema }),
    `/api/v1/members/${encodeURIComponent(memberId)}/role`,
    {
      body: JSON.stringify({ role }),
      headers: mutationHeaders(),
      method: "POST",
    },
  ).then(({ member }) => member),
  apiKeys: () => request(
    z.object({ apiKeys: z.array(apiKeySchema) }),
    "/api/v1/api-keys",
  ).then(({ apiKeys }) => apiKeys),
  issueApiKey: (
    name: string,
    expiresAt: string,
    capabilities: readonly PrincipalCapability[],
    memberId?: string,
  ) => request(
    issuedKeySchema,
    "/api/v1/api-keys",
    {
      body: JSON.stringify(
        memberId === undefined
          ? { capabilities, expiresAt, name }
          : { capabilities, expiresAt, memberId, name },
      ),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  rotateApiKey: (keyId: string) => request(
    issuedKeySchema,
    `/api/v1/api-keys/${encodeURIComponent(keyId)}/rotate`,
    { headers: mutationHeaders(), method: "POST" },
  ),
  revokeApiKey: (keyId: string) => request(
    z.object({ apiKey: apiKeySchema }),
    `/api/v1/api-keys/${encodeURIComponent(keyId)}/revoke`,
    { headers: mutationHeaders(), method: "POST" },
  ).then(({ apiKey }) => apiKey),
  /** The registered agents with their derived presence, for live surfaces. */
  agentPresence: () => request(
    z.object({ items: z.array(agentPresenceSchema) }),
    "/api/v1/agents",
  ).then(({ items }) => items),
  /**
   * Delete this artifact's resolved (or all) comment threads in one action.
   * Threads an active send carries are skipped and counted, never deleted.
   */
  clearComments: (
    projectId: string,
    artifactId: string,
    state: "all" | "resolved",
    versionId: string | null,
  ) => request(
    commentClearResultSchema,
    `/api/v1/projects/${encodeURIComponent(projectId)}/artifacts/${encodeURIComponent(artifactId)}/comments/clear`,
    {
      body: JSON.stringify(
        versionId === null ? { state } : { state, versionId },
      ),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  artifactRuntime: (projectId: string, artifactId: string) => request(
    artifactRuntimeSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/runtime?${projectQuery(projectId)}`,
  ),
  /** Set what the page of an artifact can use, such as stored data. */
  declareRuntime: (
    projectId: string,
    artifactId: string,
    expectedCurrentVersionId: string,
    declaration: RuntimeRequest,
  ) => requestNoResult(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/runtime?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({declaration, expectedCurrentVersionId}),
      headers: mutationHeaders(crypto.randomUUID()),
      method: "PUT",
    },
  ),
  /** Publish one HTML page as a new artifact that only this person sees. */
  publishOwnPage: async (
    projectId: string,
    page: {readonly html: string; readonly name: string; readonly tag: string},
  ): Promise<{readonly artifactId: string; readonly versionId: string}> => {
    const bytes = new TextEncoder().encode(page.html);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const path = "index.html";
    const plan = await request(uploadPlanSchema, "/api/v1/uploads", {
      body: JSON.stringify({
        entryPath: path,
        files: [{
          mediaType: "text/html",
          path,
          sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(""),
          size: bytes.byteLength,
        }],
        projectId,
      }),
      headers: mutationHeaders(),
      method: "POST",
    });
    const [file] = plan.files;
    const upload = `/api/v1/uploads/${encodeURIComponent(plan.uploadId)}`;
    const fileHeaders = mutationHeaders();
    fileHeaders.set("Content-Type", "text/html");
    const {pathname, search} = new URL(file.uploadUrl);
    await requestNoResult(`${pathname}${search}`, {
      body: bytes,
      headers: fileHeaders,
      method: "PUT",
    });
    const {artifact} = await request(
      publishedArtifactSchema,
      `${upload}/commit?${projectQuery(projectId)}`,
      {
        body: JSON.stringify({
          target: {accessSetting: "restricted", kind: "new_artifact", name: page.name, tags: [page.tag]},
        }),
        headers: mutationHeaders(crypto.randomUUID()),
        method: "POST",
      },
    );
    return {artifactId: artifact.id, versionId: artifact.currentVersionId};
  },
  answerDataConsent: (
    projectId: string,
    artifactId: string,
    declarationHash: string,
    granted: boolean,
    email: boolean,
  ) => request(
    z.object({declarationHash: z.string()}),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/runtime/consent?${projectQuery(projectId)}`,
    {
      body: JSON.stringify({declarationHash, email, granted}),
      headers: mutationHeaders(),
      method: "PUT",
    },
  ),
  profile: (projectId: string, artifactId: string) => request(
    selfSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/people/me?${projectQuery(projectId)}`,
  ),
  /** Search people by name, or name the visitors with these IDs. */
  people: (
    projectId: string,
    artifactId: string,
    query: {readonly text: string} | {readonly visitorIds: readonly string[]},
  ) => request(
    peopleSchema,
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/people/${"text" in query ? "find" : "get"}?${projectQuery(projectId)}`,
    {body: JSON.stringify(query), headers: mutationHeaders(), method: "POST"},
  ),
  /** List the current files of another artifact that the page declares. */
  projectFiles: (projectId: string, artifactId: string, sourceId: string) => request(
    projectFileListSchema,
    `${projectFilesPath(artifactId, sourceId)}?${projectQuery(projectId)}`,
  ),
  /** Read one part of a file of another artifact. */
  projectFile: (
    projectId: string,
    artifactId: string,
    file: {
      readonly artifactId: string;
      readonly offset?: number | undefined;
      readonly path: string;
    },
  ) => {
    const query = new URLSearchParams({offset: String(file.offset ?? 0), path: file.path});
    return request(
      projectFilePartSchema,
      `${projectFilesPath(artifactId, file.artifactId)}/content?${query}&${projectQuery(projectId)}`,
    );
  },
  /** Publish the files that a page made and the person accepted. */
  publishFromPage: (
    projectId: string,
    artifactId: string,
    change: {
      readonly expectedCurrentVersionId: string;
      readonly files: readonly PublishedText[];
      readonly remove: readonly string[];
    },
    idempotencyKey: string,
  ) => request(
    z.object({number: z.number(), versionId: z.string()}),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/page-publications?${projectQuery(projectId)}`,
    {body: JSON.stringify(change), headers: mutationHeaders(idempotencyKey), method: "POST"},
  ),
  /** Store one file. Its name goes in a header, so it reaches no access log. */
  uploadFile: (
    target: PageDataTarget,
    file: {readonly content: Blob; readonly mediaType: string; readonly name: string},
  ) => {
    const headers = mutationHeaders();
    headers.set("Content-Type", file.mediaType === "" ? "application/octet-stream" : file.mediaType);
    headers.set("X-File-Name", encodeURIComponent(file.name));
    return request(
      fileSchema,
      `${filesPath(target.artifactId)}?${dataQuery(target)}`,
      {body: file.content, headers, method: "POST"},
    );
  },
  files: (
    target: PageDataTarget,
    page: {readonly cursor?: string | undefined; readonly limit?: number | undefined},
  ) => {
    const query = new URLSearchParams();
    if (page.cursor !== undefined) query.set("cursor", page.cursor);
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    return request(
      z.object({files: z.array(fileSchema), nextCursor: z.string().nullable()}),
      `${filesPath(target.artifactId)}?${query}&${dataQuery(target)}`,
    );
  },
  deleteFile: (target: PageDataTarget, fileId: string) => request(
    z.object({existed: z.boolean()}),
    `${filesPath(target.artifactId)}/${encodeURIComponent(fileId)}?${dataQuery(target)}`,
    {headers: mutationHeaders(), method: "DELETE"},
  ),
  documents: (
    target: CollectionTarget,
    page: {readonly cursor?: string | undefined; readonly limit?: number | undefined},
  ) => {
    const query = new URLSearchParams();
    if (page.cursor !== undefined) query.set("cursor", page.cursor);
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    return request(
      z.object({documents: z.array(documentSchema), nextCursor: z.string().nullable()}),
      `${collectionPath(target)}?${query}&${dataQuery(target)}`,
    );
  },
  /** Show the person in the page. Null keeps the state. */
  enterPage: (
    projectId: string,
    artifactId: string,
    state: DocumentValue | null,
  ) => requestNoContent(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/presence?${projectQuery(projectId)}`,
    {body: JSON.stringify({state}), headers: mutationHeaders(), method: "PUT"},
  ),
  /** Replace the errors that the owner saw in the pages of the current version. */
  savePageReport: (
    projectId: string,
    artifactId: string,
    report: {readonly errors: readonly ReportedPageError[]; readonly versionId: string},
  ) => request(
    z.object({saved: z.boolean()}),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/page-report?${projectQuery(projectId)}`,
    {body: JSON.stringify(report), headers: mutationHeaders(), method: "PUT"},
  ),
  /** Send the text of a page that the person accepted to one agent. */
  sendPageMessage: (
    projectId: string,
    artifactId: string,
    message: {readonly agentId: string; readonly text: string; readonly versionId: string},
    idempotencyKey: string,
  ) => request(
    z.object({dispatchId: z.string()}),
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/page-messages?${projectQuery(projectId)}`,
    {body: JSON.stringify(message), headers: mutationHeaders(idempotencyKey), method: "POST"},
  ),
  /** The connected agents that work for the person. */
  questionAgents: (projectId: string, artifactId: string) => request(
    z.object({agents: z.array(questionAgentSchema)}),
    `${questionsPath(artifactId)}/agents?${projectQuery(projectId)}`,
  ).then(({agents}) => agents),
  pageQuestions: (projectId: string, artifactId: string) => request(
    z.object({questions: z.array(pageQuestionSchema)}),
    `${questionsPath(artifactId)}?${projectQuery(projectId)}`,
  ).then(({questions}) => questions),
  /** Send a question of a page that the person accepted to one agent. */
  askAgent: (
    projectId: string,
    artifactId: string,
    question: {
      readonly agentId: string;
      readonly reference: string | null;
      readonly schema: DocumentValue | null;
      readonly text: string;
      readonly versionId: string;
    },
    idempotencyKey: string,
  ) => request(
    z.object({id: z.string()}),
    `${questionsPath(artifactId)}?${projectQuery(projectId)}`,
    {body: JSON.stringify(question), headers: mutationHeaders(idempotencyKey), method: "POST"},
  ).then(({id}) => id),
  cancelQuestion: (projectId: string, artifactId: string, questionId: string) =>
    requestNoContent(
      `${questionsPath(artifactId)}/${encodeURIComponent(questionId)}?${projectQuery(projectId)}`,
      {headers: mutationHeaders(), method: "DELETE"},
    ),
  sendPageEvent: (
    projectId: string,
    artifactId: string,
    event: {readonly page: string; readonly topic: string; readonly value: JsonValue},
  ) => requestNoContent(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/page-events?${projectQuery(projectId)}`,
    {body: JSON.stringify(event), headers: mutationHeaders(), method: "POST"},
  ),
  /** Read the changed collections, and wait for a change after a revision. */
  dataChanges: (
    target: PageDataTarget,
    after: number | null,
    presence: string | null,
    signal: AbortSignal,
  ) => request(
    dataChangesSchema,
    `/api/v1/artifacts/${encodeURIComponent(target.artifactId)}/data/changes?${dataQuery(target)}${
      after === null ? "" : `&after=${after}&wait=${changeWaitSeconds}`
    }${presence === null ? "" : `&presence=${presence}`}`,
    {signal},
  ),
  queryDocuments: (
    target: CollectionTarget,
    {cursor, limit, orderBy, where}: QueryOptions,
  ) => request(
    z.object({documents: z.array(documentSchema), nextCursor: z.string().nullable()}),
    `${collectionPath(target)}/query?${dataQuery(target)}`,
    {
      body: JSON.stringify({cursor, limit, orderBy, where}),
      headers: mutationHeaders(),
      method: "POST",
    },
  ),
  document: (target: DocumentTarget) => request(documentSchema, documentUrl(target)),
  writeDocument: (
    target: DocumentTarget,
    mode: "merge" | "set",
    input: {readonly expectedRevision?: number | undefined; readonly value: JsonValue},
  ) => request(
    documentSchema.pick({collection: true, id: true, revision: true, updatedAt: true}),
    documentUrl(target),
    {
      body: JSON.stringify(input),
      headers: mutationHeaders(),
      method: mode === "merge" ? "PATCH" : "PUT",
    },
  ),
  /** List the shared data that the page keeps. Only a manager can do this. */
  storedData: ({artifactId, projectId}: StoredDataTarget) => request(
    storedDataSchema,
    `${storedDataPath(artifactId)}?${projectQuery(projectId)}`,
  ),
  storedRecords: (
    {artifactId, projectId}: StoredDataTarget,
    collection: string,
    cursor: string | null,
  ) => {
    const query = new URLSearchParams({collection, projectId});
    if (cursor !== null) query.set("cursor", cursor);
    return request(
      z.object({documents: z.array(documentSchema), nextCursor: z.string().nullable()}),
      `${storedDataPath(artifactId)}/records?${query}`,
    );
  },
  changeStoredRecord: (
    target: StoredDataTarget,
    record: StoredRecord,
    value: DocumentValue,
  ) => request(
    documentSchema.pick({revision: true, updatedAt: true}),
    storedRecordUrl(target, record),
    {
      body: JSON.stringify({expectedRevision: record.revision, value}),
      headers: mutationHeaders(),
      method: "PUT",
    },
  ),
  deleteStoredRecord: (target: StoredDataTarget, record: StoredRecord) => request(
    z.object({existed: z.boolean()}),
    storedRecordUrl(target, record),
    {
      body: JSON.stringify({expectedRevision: record.revision}),
      headers: mutationHeaders(),
      method: "DELETE",
    },
  ),
  deleteDocument: (
    target: DocumentTarget,
    input: {readonly expectedRevision?: number | undefined},
  ) => request(
    z.object({existed: z.boolean()}),
    documentUrl(target),
    {
      body: JSON.stringify(input),
      headers: mutationHeaders(),
      method: "DELETE",
    },
  ),
};
