import {z} from "zod";

import {
  CommentWatchService,
  type MailboxCommand,
} from "../application/comment-watch.js";
import {
  type ClaimedNotice,
  maximumNoticeComments,
  maximumWatchedArtifacts,
  type WaitingNotice,
} from "../core/comment-watch.js";
import type {RegisteredAgentRecord} from "../core/model.js";
import {artifactIdSchema, optionalProjectIdSchema} from "./artifact-tool-schemas.js";
import type {ToolGroupContext} from "./tool-group.js";
import {idempotentWriteAnnotations, toolResult} from "./tool-results.js";

/** The limits of comment subscriptions, for `artifact_capabilities`. */
export const commentWatchCapability = {
  schema: z.object({
    maximumCommentsPerNotice: z.number(),
    maximumWatchedArtifacts: z.number(),
    tools: z.array(z.string()),
  }).strict(),
  value: {
    maximumCommentsPerNotice: maximumNoticeComments,
    maximumWatchedArtifacts,
    tools: ["artifact_watch", "artifact_unwatch"],
  },
};

/** The name that an agent shows to people, for each tool that registers it. */
export const mailboxAgentNameSchema = z.string().trim().min(1).max(120)
  .nullable().default(null)
  .describe(
    "The name that people see for your mailbox. Start it with the name of your product, for example Claude or Codex, because a comment that mentions @claude goes only to an agent with that name. Send the same name in each list and claim call of dispatch_inbox; without it, the name becomes \"mailbox agent\".",
  );

/** One waiting notice in the list of `dispatch_inbox`. */
export const waitingNoticeSchema = z.object({
  artifactId: z.string(),
  commentCount: z.number().int().positive(),
  createdAt: z.string(),
  kind: z.literal("comment_notice"),
  moreComments: z.boolean(),
  projectId: z.string(),
}).strict();

/** One claimed notice in the answer of `dispatch_inbox`. */
export const claimedNoticeSchema = z.object({
  artifactId: z.string(),
  comments: z.array(z.object({
    createdAt: z.string(),
    replyId: z.string().nullable().describe(
      "Null for the comment that opened the thread.",
    ),
    threadId: z.string(),
  }).strict()),
  dispatchId: z.string().describe("Report the notice with this ID."),
  kind: z.literal("comment_notice"),
  message: z.string(),
  moreComments: z.boolean(),
  projectId: z.string(),
}).strict();

/** Whether a reported ID names a notice and not a dispatch. */
export const isNoticeId = (id: string | undefined): boolean =>
  id?.startsWith("ntc_") === true;

/** Show one waiting notice. */
export const waitingNoticeProjection = (
  notice: WaitingNotice,
): z.infer<typeof waitingNoticeSchema> => ({...notice, kind: "comment_notice"});

/** Show one claimed notice with the next steps of the agent. */
export function claimedNoticeProjection(
  {artifactId, comments, id, moreComments, projectId}: ClaimedNotice,
): z.infer<typeof claimedNoticeSchema> {
  const threads = [...new Set(comments.map(({threadId}) => threadId))];
  return {
    artifactId,
    comments: [...comments],
    dispatchId: id,
    kind: "comment_notice",
    message: [
      `Notice ${id}: ${comments.length} new comment(s) on artifact ${artifactId} of project ${projectId}.`,
      `Threads: ${threads.join(", ")}`,
      ...moreComments
        ? ["The artifact has more new comments than this notice names. Use comment_list to find them."]
        : [],
      `Read each thread with comment_get. Then report operation "delivered" with dispatchId ${id}. The threads stay open until a person or an agent resolves them.`,
    ].join("\n"),
    moreComments,
    projectId,
  };
}

/** The notice operations of the mailbox behind `dispatch_inbox`. */
export function mailboxNotices(context: Pick<ToolGroupContext, "run">) {
  return {
    /** Null if none waits, or if the mailbox holds another claim. */
    claim: (command: MailboxCommand) =>
      context.run(CommentWatchService.use((watches) => watches.claimNotice(command))),
    holds: (command: MailboxCommand) =>
      context.run(CommentWatchService.use((watches) => watches.holdsNotice(command))),
    list: (command: MailboxCommand) =>
      context.run(CommentWatchService.use((watches) => watches.listNotices(command))),
    report: (command: MailboxCommand, noticeId: string) =>
      context.run(CommentWatchService.use((watches) =>
        watches.reportNotice({...command, noticeId})
      )),
  };
}

const watchStateSchema = z.object({
  artifactId: z.string(),
  watching: z.boolean(),
}).strict();

/** Register the tools that start and end a comment subscription. */
export function registerCommentWatchTools(
  context: ToolGroupContext,
  registerMailbox: (agentName: string | null) => Promise<RegisteredAgentRecord>,
): void {
  const {principal} = context;

  context.register(
    "artifact_watch",
    {
      title: "Watch the comments of an artifact",
      description:
        "Get a notice in your dispatch_inbox for new comments and replies on an artifact. Comments that exist now and your own comments create no notice. The server does not call you: use dispatch_inbox with operation claim to get the oldest notice. The subscription ends if you lose access to the artifact, if the artifact is deleted, or if you use no dispatch_inbox for 7 days. The server then deletes the waiting notice, and you must call artifact_watch again after you get access. A repeated call changes nothing.",
      inputSchema: z.object({
        agentName: mailboxAgentNameSchema,
        artifactId: artifactIdSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: watchStateSchema,
      annotations: idempotentWriteAnnotations,
    },
    ({agentName, artifactId, projectId}) => toolResult(async () => {
      const agent = await registerMailbox(agentName);
      await context.run(CommentWatchService.use((watches) =>
        watches.watch({agentId: agent.id, artifactId, principal, projectId})
      ));
      return {artifactId, watching: true};
    }),
  );

  context.register(
    "artifact_unwatch",
    {
      title: "Stop watching an artifact",
      description:
        "End your subscription to the comments of an artifact and delete its waiting notice. The call also succeeds if you do not watch the artifact.",
      inputSchema: z.object({artifactId: artifactIdSchema}).strict(),
      outputSchema: watchStateSchema,
      annotations: idempotentWriteAnnotations,
    },
    ({artifactId}) => toolResult(async () => {
      await context.run(CommentWatchService.use((watches) =>
        watches.unwatch({artifactId, principal})
      ));
      return {artifactId, watching: false};
    }),
  );
}
