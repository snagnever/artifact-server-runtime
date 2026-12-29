import type {Hono} from "hono";
import {z} from "zod";

import {ProjectAccessService} from "../application/project-access.js";
import {projectAccessModes} from "../core/model.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const accessRoute = "/api/v1/projects/:projectId/access";
const peopleRoute = "/api/v1/projects/:projectId/people";
const personRoute = `${peopleRoute}/:memberId` as const;

const identifierSchema = z.string().min(1).max(200);

/** Validates who enters a project, in each request that sets it. */
export const projectAccessModeSchema = z.enum([
  projectAccessModes.open,
  projectAccessModes.closed,
]);
const findMembersSchema = z.object({text: z.string().max(200)}).strict();
const changeAccessSchema = z.object({access: projectAccessModeSchema}).strict();

/** Add the routes that open or close a project and change its list of people. */
export function registerProjectAccessRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run}: PageCapabilityRouteContext,
): void {
  app.get(accessRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json(await run(context, ProjectAccessService.use((projects) =>
      projects.describe({
        principal: context.get("principal"),
        projectId: identifierSchema.parse(context.req.param("projectId")),
      })
    )));
  });

  app.put(accessRoute, boundedJsonBody, async (context) => {
    const {access} = changeAccessSchema.parse(await context.req.json());
    return context.json({
      project: await run(context, ProjectAccessService.use((projects) =>
        projects.changeAccess({
          access,
          principal: context.get("principal"),
          projectId: identifierSchema.parse(context.req.param("projectId")),
        })
      )),
    });
  });

  app.get(peopleRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({
      people: await run(context, ProjectAccessService.use((projects) =>
        projects.listPeople({
          principal: context.get("principal"),
          projectId: identifierSchema.parse(context.req.param("projectId")),
        })
      )),
    });
  });

  app.post(`${peopleRoute}/find`, boundedJsonBody, async (context) => {
    context.header("Cache-Control", "private, no-store");
    const {text} = findMembersSchema.parse(await context.req.json());
    return context.json({
      members: await run(context, ProjectAccessService.use((projects) =>
        projects.findMembers({
          principal: context.get("principal"),
          projectId: identifierSchema.parse(context.req.param("projectId")),
          text,
        })
      )),
    });
  });

  app.put(personRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({
      people: await run(context, ProjectAccessService.use((projects) =>
        projects.addPerson({
          memberId: identifierSchema.parse(context.req.param("memberId")),
          principal: context.get("principal"),
          projectId: identifierSchema.parse(context.req.param("projectId")),
        })
      )),
    });
  });

  app.delete(personRoute, async (context) => {
    await run(context, ProjectAccessService.use((projects) =>
      projects.removePerson({
        memberId: identifierSchema.parse(context.req.param("memberId")),
        principal: context.get("principal"),
        projectId: identifierSchema.parse(context.req.param("projectId")),
      })
    ));
    return context.body(null, 204);
  });
}
