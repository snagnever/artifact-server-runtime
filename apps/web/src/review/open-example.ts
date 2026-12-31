import {api, type Principal, type Project} from "@/api/client";
import {t} from "@/language/language";

import {ownsArtifact} from "./artifact-ownership.ts";
import {exampleDeclaration, exampleName, examplePage, exampleTag} from "./example-page.ts";
import template from "./example-page.html?raw";
import scene from "./example-scene.svg?raw";
import {firstProject} from "./first-visit.ts";
import {reviewHref} from "./review-routes.ts";

/**
 * The address of the example of this person. The first call publishes it, and
 * only the person can see it. A later call finds it again.
 */
export async function findOrCreateExample(
  principal: Principal,
  projects: readonly Project[],
): Promise<string> {
  const project = firstProject(projects);
  if (project === undefined) throw new Error(t("Create a project first. The example needs one."));
  const {artifacts} = await api.artifacts(project.id, null, [exampleTag]);
  const existing = artifacts.find(({artifact}) => ownsArtifact(principal, artifact))?.artifact;
  const {artifactId, versionId} = existing === undefined
    ? await api.publishOwnPage(project.id, {html: examplePage({scene, template}), name: exampleName(), tag: exampleTag})
    : {artifactId: existing.id, versionId: existing.currentVersionId};
  // A stop between the two requests leaves an example that cannot keep its data.
  const runtime = existing === undefined ? null : await api.artifactRuntime(project.id, artifactId);
  if (runtime === null || runtime.declaration === null) {
    await api.declareRuntime(project.id, artifactId, versionId, exampleDeclaration);
  }
  return reviewHref({
    artifactId, mode: null, path: null, projectId: project.id, versionId: null, view: "focus",
  });
}
