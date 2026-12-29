import {z} from "zod";

import {selectableRoles} from "../core/artifact-data.js";
import {accessSettings, type PublishedVersion} from "../core/model.js";
import {
  artifactBrowserUrl,
  versionBrowserUrl,
} from "../http/artifact-http-links.js";

export const accessSettingSchema = z.enum([
  accessSettings.accountRequired,
  accessSettings.publicLink,
  accessSettings.restricted,
]);
export const artifactIdSchema = z.string().min(1).max(200);
export const projectIdSchema = z.string().min(1).max(200);
export const optionalProjectIdSchema = projectIdSchema.nullable().default(null);
export const versionIdSchema = z.string().min(1).max(200);
export const idempotencyKeySchema = z.string().min(16).max(200);
export const expectedVersionSchema = z.string().min(1).max(200);
export const selectableRoleSchema = z.enum(selectableRoles).nullable()
  .default(null).describe(
    "Use the rules of a lower role to test them: member is a signed-in reader, and public is a person without an account. You remain yourself: your own documents and your personal area stay yours, and an allowed write is real. By default, your own role applies.",
  );
export const filePathSchema = z.string().min(1).max(1_024).describe(
  "A relative path with \"/\" separators, such as assets/site.css.",
);
export const retryKeySchema = idempotencyKeySchema.describe(
  "A new unique value of 16 to 200 characters for each operation. Repeat it only to retry the same input.",
);
export const tagSchema = z.string().min(1).max(200);
export const artifactRecordSchema = z.object({
  accessSetting: accessSettingSchema,
  createdAt: z.string(),
  ownerPrincipalId: z.string().nullable(),
  currentVersionId: z.string(),
  deletedAt: z.string().nullable(),
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
  reviewMode: z.enum(["annotate", "interact"]),
  tags: z.array(z.string()),
}).strict();
export const versionRecordSchema = z.object({
  artifactId: z.string(),
  contentToken: z.string(),
  createdAt: z.string(),
  entryPath: z.string(),
  id: z.string(),
  manifestDigest: z.string(),
  number: z.number().int().positive(),
  publishedByPage: z.boolean().describe(
    "Whether a page of the artifact published this version, after the publisher accepted the change in Review.",
  ),
  publisherPrincipalId: z.string(),
  projectId: z.string(),
  routingMode: z.enum(["static", "spa"]),
}).strict();
export const artifactStateSchema = z.object({
  artifact: artifactRecordSchema,
  replayed: z.boolean(),
  version: versionRecordSchema,
}).strict();
export const publishedVersionSchema = artifactStateSchema.extend({
  links: z.object({
    artifact: z.url().describe("The link to give to the user. With ?mode=annotate, it opens ready to comment for a signed-in person."),
    review: z.url().describe("The same address as artifact."),
    version: z.url().describe("The raw content of this version, for your own check."),
  }).strict(),
  nextStep: z.string().optional().describe("What to do before you give the link to the user."),
  runtimeDeclared: z.literal(true).optional().describe(
    "The artifact has the declaration that you sent, so its page can use the data.",
  ),
}).strict();

/** The result of each tool that publishes a version. */
export function publishedVersionProjection(
  applicationUrl: URL,
  contentDomain: string,
  published: PublishedVersion,
  runtimeDeclared = false,
) {
  const result = {
    artifact: published.artifact,
    links: {
      artifact: artifactBrowserUrl(applicationUrl, published.artifact.id),
      review: artifactBrowserUrl(applicationUrl, published.artifact.id),
      version: versionBrowserUrl(
        applicationUrl,
        contentDomain,
        published.version.contentToken,
      ),
    },
    replayed: published.replayed,
    version: published.version,
  };
  return runtimeDeclared ? {...result, runtimeDeclared: true as const} : result;
}

/** The one link that a person needs after a publication. */
export function publicationSummary(published: {
  readonly artifact: {readonly name: string};
  readonly links: {readonly artifact: string};
  readonly nextStep?: string;
  readonly runtimeDeclared?: true;
}): string {
  return [
    `Published ${JSON.stringify(published.artifact.name)}.`,
    `Link: ${published.links.artifact}`,
    ...(published.runtimeDeclared === true ? ["The declaration is active."] : []),
    ...(published.nextStep === undefined ? [] : [`Next step: ${published.nextStep}`]),
  ].join("\n");
}
