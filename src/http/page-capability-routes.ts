import type {Effect, Schema} from "effect";
import type {Context, Hono, MiddlewareHandler} from "hono";
import {z} from "zod";

import type {ApplicationServices} from "../application/application-runtime.js";
import type {CapabilityCommand} from "../application/artifact-capability.js";
import {
  ArtifactPeopleService,
  maximumPeopleIds,
} from "../application/artifact-people.js";
import type {
  AuthenticationFailure,
  AuthenticationService,
} from "../application/authentication.js";
import type {Principal} from "../core/identity.js";
import {PagePresenceService} from "../application/page-presence.js";
import {PageMessageService} from "../application/page-messages.js";
import {PagePublicationService} from "../application/page-publication.js";
import {PageQuestionService} from "../application/page-questions.js";
import {PageReportService} from "../application/page-reports.js";
import {ProjectFileService} from "../application/project-files.js";
import {maximumReferenceCharacters} from "../core/page-questions.js";
import {
  maximumPageErrorCharacters,
  maximumPageErrors,
  pageErrorKinds,
} from "../core/page-report.js";
import type {HttpEnvironment} from "./create-http-app.js";

const peopleRoute = "/api/v1/artifacts/:artifactId/people";
const publicationRoute = "/api/v1/artifacts/:artifactId/page-publications";

const messagesRoute = "/api/v1/artifacts/:artifactId/page-messages";
const questionsRoute = "/api/v1/artifacts/:artifactId/page-questions";
const reportRoute = "/api/v1/artifacts/:artifactId/page-report";
const presenceRoute = "/api/v1/artifacts/:artifactId/presence";
const pageEventsRoute = "/api/v1/artifacts/:artifactId/page-events";
const projectFilesRoute = "/api/v1/artifacts/:artifactId/project-files/:sourceArtifactId";

// A schema for JSON would drop a `__proto__` member and recurse into any depth.
const jsonValueSchema = z.custom<Schema.Json>((value) => value !== undefined);
// The people service is the single authority for the length of a search.
const findPeopleSchema = z.object({text: z.string()}).strict();
const getPeopleSchema = z.object({
  visitorIds: z.array(z.string().max(200)).max(maximumPeopleIds),
}).strict();

// The text publication is the single authority for the limits.
const pagePublicationSchema = z.object({
  expectedCurrentVersionId: z.string(),
  files: z.array(z.object({
    mediaType: z.string().trim().min(1).max(200).nullable().default(null),
    path: z.string(),
    text: z.string(),
  }).strict()),
  remove: z.array(z.string()).default([]),
}).strict();
// The presence service is the single authority for the sizes and the topics.
const presenceSchema = z.object({state: jsonValueSchema}).strict();
// The message service is the single authority for the length of a text.
const pageMessageSchema = z.object({
  agentId: z.string().min(1).max(200),
  text: z.string(),
  versionId: z.string().min(1).max(200),
}).strict();
// The question service is the single authority for the sizes and the schema.
const pageQuestionSchema = z.object({
  agentId: z.string().min(1).max(200),
  reference: z.string().min(1).max(maximumReferenceCharacters).nullable().default(null),
  schema: jsonValueSchema.nullable().default(null),
  text: z.string(),
  versionId: z.string().min(1).max(200),
}).strict();
const pageEventSchema = z.object({
  page: z.string().min(1).max(100),
  topic: z.string().max(100),
  value: jsonValueSchema,
}).strict();
const pageErrorTextSchema = z.string().max(maximumPageErrorCharacters);
const pageReportSchema = z.object({
  errors: z.array(z.object({
    kind: z.enum(pageErrorKinds),
    line: z.number().int().positive().nullable(),
    message: pageErrorTextSchema,
    path: z.string().min(1).max(1_024),
    source: pageErrorTextSchema.nullable(),
  }).strict()).max(maximumPageErrors),
  versionId: z.string().min(1).max(200),
}).strict();
const projectFileQuerySchema = z.object({
  offset: z.coerce.number().int().nonnegative().default(0),
  path: z.string().min(1).max(1_024),
});
const idempotencyKeySchema = z.string().min(16).max(200);

/** What the routes use of the application that contains them. */
export interface PageCapabilityRouteContext {
  /** Check the credential of the request again, after a wait. */
  readonly authenticate: (context: Context<HttpEnvironment>) => Effect.Effect<
    Principal,
    AuthenticationFailure,
    AuthenticationService
  >;
  readonly boundedJsonBody: MiddlewareHandler<HttpEnvironment>;
  /** False when the client closed the request or the server stops. */
  readonly mayWait: (context: Context<HttpEnvironment>) => boolean;
  readonly run: <Value, Failure>(
    context: Context<HttpEnvironment>,
    effect: Effect.Effect<Value, Failure, ApplicationServices>,
  ) => Promise<Value>;
  /** The artifact that the request names, for its authenticated caller. */
  readonly target: (context: Context<HttpEnvironment>) => CapabilityCommand;
}

/**
 * Add the routes behind the capabilities of a page. A search is a POST, so that
 * no name reaches the address of a request or an access log.
 */
export function registerPageCapabilityRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: PageCapabilityRouteContext,
): void {
  app.use(`${peopleRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.use(`${projectFilesRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.get(projectFilesRoute, async (context) => {
    const sourceArtifactId = context.req.param("sourceArtifactId");
    return context.json(await run(
      context,
      ProjectFileService.use((files) =>
        files.list({...target(context), sourceArtifactId})
      ),
    ));
  });

  app.get(`${projectFilesRoute}/content`, async (context) => {
    const sourceArtifactId = context.req.param("sourceArtifactId");
    const {offset, path} = projectFileQuerySchema.parse(context.req.query());
    return context.json(await run(
      context,
      ProjectFileService.use((files) =>
        files.read({...target(context), offset, path, sourceArtifactId})
      ),
    ));
  });

  app.get(`${peopleRoute}/me`, async (context) =>
    context.json(await run(
      context,
      ArtifactPeopleService.use((people) => people.me(target(context))),
    )));

  app.post(`${peopleRoute}/find`, boundedJsonBody, async (context) => {
    const {text} = findPeopleSchema.parse(await context.req.json());
    return context.json({
      people: await run(
        context,
        ArtifactPeopleService.use((people) =>
          people.find({...target(context), text})
        ),
      ),
    });
  });

  app.post(`${peopleRoute}/get`, boundedJsonBody, async (context) => {
    const {visitorIds} = getPeopleSchema.parse(await context.req.json());
    return context.json({
      people: await run(
        context,
        ArtifactPeopleService.use((people) =>
          people.get({...target(context), visitorIds})
        ),
      ),
    });
  });

  app.put(presenceRoute, boundedJsonBody, async (context) => {
    const {state} = presenceSchema.parse(await context.req.json());
    await run(
      context,
      PagePresenceService.use((presence) => presence.enter({...target(context), state})),
    );
    return context.body(null, 204);
  });

  app.post(pageEventsRoute, boundedJsonBody, async (context) => {
    const event = pageEventSchema.parse(await context.req.json());
    await run(
      context,
      PagePresenceService.use((presence) => presence.send({...target(context), ...event})),
    );
    return context.body(null, 204);
  });

  app.put(reportRoute, boundedJsonBody, async (context) => {
    const report = pageReportSchema.parse(await context.req.json());
    const saved = await run(
      context,
      PageReportService.use((reports) => reports.save({...target(context), ...report})),
    );
    return context.json({saved});
  });

  app.post(messagesRoute, boundedJsonBody, async (context) => {
    const message = pageMessageSchema.parse(await context.req.json());
    const idempotencyKey = idempotencyKeySchema.parse(
      context.req.header("idempotency-key"),
    );
    const {dispatch, replayed} = await run(
      context,
      PageMessageService.use((messages) =>
        messages.send({...target(context), ...message, idempotencyKey})
      ),
    );
    return context.json({dispatchId: dispatch.id}, replayed ? 200 : 201);
  });

  app.use(`${questionsRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.get(questionsRoute, async (context) =>
    context.json({
      questions: await run(
        context,
        PageQuestionService.use((questions) => questions.list(target(context))),
      ),
    }));

  app.get(`${questionsRoute}/agents`, async (context) => {
    const agents = await run(
      context,
      PageQuestionService.use((questions) => questions.agents(target(context))),
    );
    return context.json({
      agents: agents.map(({agent}) => ({
        displayName: agent.displayName,
        evidence: agent.capabilities.evidence,
        id: agent.id,
        workingDirectory: agent.workingDirectory,
      })),
    });
  });

  app.post(questionsRoute, boundedJsonBody, async (context) => {
    const {schema, ...question} = pageQuestionSchema.parse(await context.req.json());
    const idempotencyKey = idempotencyKeySchema.parse(
      context.req.header("idempotency-key"),
    );
    const id = await run(
      context,
      PageQuestionService.use((questions) =>
        questions.ask({
          ...target(context),
          ...question,
          idempotencyKey,
          schemaJson: schema === null ? null : JSON.stringify(schema),
        })
      ),
    );
    return context.json({id}, 201);
  });

  app.delete(`${questionsRoute}/:questionId`, async (context) => {
    const questionId = context.req.param("questionId");
    await run(
      context,
      PageQuestionService.use((questions) =>
        questions.cancel({...target(context), questionId})
      ),
    );
    return context.body(null, 204);
  });

  app.post(publicationRoute, boundedJsonBody, async (context) => {
    const publication = pagePublicationSchema.parse(await context.req.json());
    const idempotencyKey = idempotencyKeySchema.parse(
      context.req.header("idempotency-key"),
    );
    const {replayed, version} = await run(
      context,
      PagePublicationService.use((pages) =>
        pages.publish({...target(context), ...publication, idempotencyKey})
      ),
    );
    return context.json({number: version.number, versionId: version.id}, replayed ? 200 : 201);
  });
}
