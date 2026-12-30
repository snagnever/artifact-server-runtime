import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  apiHeaders,
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";
import {publishNew} from "../support/publishing.js";

const artifactPageSchema = z.object({
  artifacts: z.array(z.object({
    artifact: z.object({id: z.string()}),
    commentCount: z.number().int().nonnegative(),
  })),
  nextCursor: z.string().nullable(),
});

describe("artifact catalog comment queries", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  test("ART-011-B ART-011-F: comment filters and ordering run before keyset pagination", async () => {
    const mostCommented = await publishNew(server, installation, {
      accessSetting: "account_required",
      content: "most commented",
      idempotencyKey: "catalog-comments-most",
      name: "Most commented",
    });
    const oneComment = await publishNew(server, installation, {
      accessSetting: "account_required",
      content: "one comment",
      idempotencyKey: "catalog-comments-one",
      name: "One comment",
    });
    const noComments = await publishNew(server, installation, {
      accessSetting: "account_required",
      content: "no comments",
      idempotencyKey: "catalog-comments-none",
      name: "No comments",
    });
    await createComment(mostCommented.body.artifact.id, mostCommented.body.version.id, 1);
    await createComment(mostCommented.body.artifact.id, mostCommented.body.version.id, 2);
    await createComment(oneComment.body.artifact.id, oneComment.body.version.id, 3);

    const first = await list({limit: "1", sort: "comments"});
    expect(first.artifacts).toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({id: mostCommented.body.artifact.id}),
        commentCount: 2,
      }),
    ]);
    expect(first.nextCursor).not.toBeNull();
    const second = await list({
      cursor: first.nextCursor ?? "",
      limit: "1",
      sort: "comments",
    });
    expect(second.nextCursor).not.toBeNull();
    expect(second.artifacts).toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({id: oneComment.body.artifact.id}),
        commentCount: 1,
      }),
    ]);
    const third = await list({
      cursor: second.nextCursor ?? "",
      limit: "1",
      sort: "comments",
    });
    expect(third.artifacts).toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({id: noComments.body.artifact.id}),
        commentCount: 0,
      }),
    ]);
    expect(third.nextCursor).toBeNull();

    const withComments = await list({comments: "with", sort: "comments"});
    expect(withComments.artifacts.map(({artifact}) => artifact.id)).toEqual([
      mostCommented.body.artifact.id,
      oneComment.body.artifact.id,
    ]);
    const withoutComments = await list({comments: "without"});
    expect(withoutComments.artifacts.map(({artifact}) => artifact.id)).toEqual([
      noComments.body.artifact.id,
    ]);

    const chronological = await list({limit: "1", sort: "newest"});
    const mismatchedCursor = await fetch(`${server.baseUrl}/api/v1/artifacts?${
      new URLSearchParams({
        cursor: chronological.nextCursor ?? "",
        limit: "1",
        projectId: "prj_default",
        sort: "comments",
      })
    }`, {headers: {Authorization: `Bearer ${installation.apiToken}`}});
    expect(mismatchedCursor.status).toBe(422);
    expect(await mismatchedCursor.json()).toMatchObject({
      error: {code: "INVALID_INPUT"},
    });
  });

  test("CMT-030-F: a resolved comment does not count, and its artifact still has comments", async () => {
    const publish = (name: string) => publishNew(server, installation, {
      accessSetting: "account_required", content: name, idempotencyKey: `catalog-state-${name}`, name,
    });
    const [resolved, open] = [(await publish("Resolved")).body, (await publish("Open")).body];
    await createComment(open.artifact.id, open.version.id, 1);
    const threads = [
      await createComment(resolved.artifact.id, resolved.version.id, 2),
      await createComment(resolved.artifact.id, resolved.version.id, 3),
    ];
    const counts = async (query: Readonly<Record<string, string>>) =>
      (await list(query)).artifacts.map(({artifact, commentCount}) => [artifact.id, commentCount]);
    expect(await counts({sort: "comments"}))
      .toEqual([[resolved.artifact.id, 2], [open.artifact.id, 1]]);
    for (const threadId of threads) {
      // eslint-disable-next-line no-await-in-loop
      await setState(resolved.artifact.id, threadId, "resolved");
    }
    const ordered = [[open.artifact.id, 1], [resolved.artifact.id, 0]];
    expect(await counts({sort: "comments"})).toEqual(ordered);
    expect(await counts({comments: "with", sort: "comments"})).toEqual(ordered);
    expect(await counts({comments: "without"})).toEqual([]);
    await setState(resolved.artifact.id, threads[0] ?? "", "open");
    expect(await counts({comments: "with"})).toContainEqual([resolved.artifact.id, 1]);
  });

  async function setState(
    artifactId: string,
    threadId: string,
    state: "open" | "resolved",
  ): Promise<void> {
    const response = await fetch(
      `${server.baseUrl}/api/v1/artifacts/${artifactId}/comments/${threadId}`,
      {
        body: JSON.stringify({state}),
        headers: apiHeaders(installation, `${threadId}-${state}`),
        method: "PATCH",
      },
    );
    expect(response.status).toBe(200);
  }

  async function list(
    query: Readonly<Record<string, string>>,
  ): Promise<z.infer<typeof artifactPageSchema>> {
    const response = await fetch(`${server.baseUrl}/api/v1/artifacts?${
      new URLSearchParams({projectId: "prj_default", ...query})
    }`, {headers: {Authorization: `Bearer ${installation.apiToken}`}});
    expect(response.status).toBe(200);
    return artifactPageSchema.parse(await response.json());
  }

  async function createComment(
    artifactId: string,
    versionId: string,
    index: number,
  ): Promise<string> {
    const response = await fetch(
      `${server.baseUrl}/api/v1/artifacts/${artifactId}/versions/${versionId}/comments`,
      {
        body: JSON.stringify({body: `Catalog observation ${index}.`}),
        headers: apiHeaders(installation, `catalog-comment-${index}`),
        method: "POST",
      },
    );
    expect(response.status).toBe(201);
    return z.object({thread: z.object({id: z.string()})}).parse(await response.json()).thread.id;
  }
});
