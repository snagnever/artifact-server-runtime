import type {Hono} from "hono";
import {z} from "zod";

import {
  type ArtifactMentionView,
  CommentMentionService,
  type MentionInput,
} from "../application/comment-mentions.js";
import {
  maximumCommentMentions,
  mentionableAgentNames,
  mentionKinds,
  type MemberMentions,
} from "../core/comment-mention.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const artifactMentionsRoute = "/api/v1/artifacts/:artifactId/comment-mentions";
const ownMentionsRoute = "/api/v1/mentions";

const identifierSchema = z.string().min(1).max(200);

/** Validates the mentions of a comment, in each request that stores one. */
export const mentionInputsSchema: z.ZodType<readonly MentionInput[]> = z.array(
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal(mentionKinds.agent),
      name: z.enum(mentionableAgentNames),
    }).strict(),
    z.object({
      kind: z.literal(mentionKinds.member),
      memberId: identifierSchema,
    }).strict(),
  ]),
).max(maximumCommentMentions);
const findCandidatesSchema = z.object({text: z.string().max(200)}).strict();
const markReadSchema = z.object({
  /** Null marks each mention of the caller. */
  commentId: identifierSchema.nullable(),
}).strict();

/** Add the routes for the people and the agents that comments mention. */
export function registerCommentMentionRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: PageCapabilityRouteContext,
): void {
  app.get(artifactMentionsRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    const mentions: readonly ArtifactMentionView[] = await run(
      context,
      CommentMentionService.use((service) => service.listForArtifact(target(context))),
    );
    return context.json({mentions});
  });

  app.post(`${artifactMentionsRoute}/find`, boundedJsonBody, async (context) => {
    context.header("Cache-Control", "private, no-store");
    const {text} = findCandidatesSchema.parse(await context.req.json());
    return context.json(await run(context, CommentMentionService.use((service) =>
      service.findCandidates({...target(context), text})
    )));
  });

  app.get(ownMentionsRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json(ownMentionsResponse(
      await run(context, CommentMentionService.use((service) =>
        service.listOwn(context.get("principal"))
      )),
    ));
  });

  app.post(`${ownMentionsRoute}/read`, boundedJsonBody, async (context) => {
    context.header("Cache-Control", "private, no-store");
    const {commentId} = markReadSchema.parse(await context.req.json());
    return context.json(ownMentionsResponse(
      await run(context, CommentMentionService.use((service) =>
        service.markOwnRead({commentId, principal: context.get("principal")})
      )),
    ));
  });
}

function ownMentionsResponse({items, unread}: MemberMentions) {
  return {
    items: items.map(({author, ...mention}) => ({
      ...mention,
      authorId: author.principalId,
      authorName: author.displayName,
    })),
    unread,
  };
}
