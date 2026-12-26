import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {maximumNoticeComments} from "../../src/core/comment-watch.js";
import {ArtifactDataFixture, browserPerson, serviceKey} from "./artifact-data.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type DocumentStorageConnection,
} from "./document-storage.js";

const owner = browserPerson("watch-owner");
const service = serviceKey("watch-service", []);
const startedAt = Date.parse("2026-12-26T12:00:00.000Z");
const minute = 60_000;
const at = (milliseconds: number) => new Date(startedAt + milliseconds).toISOString();
const author = (principal: typeof owner) => ({
  authorizedByPrincipalId: null,
  displayName: principal.displayName,
  principalId: principal.id,
  principalKind: principal.kind,
});

/** Define the storage behavior of comment subscriptions for one database. */
export function defineCommentWatchContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`AGT-008: comment subscriptions on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connection: DocumentStorageConnection;
    let agentId: string;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      connection = await fixture.storage.connect();
      agentId = (await connection.repository.registerAgent({
        agentSessionId: null,
        capabilities: {beacon: false, evidence: "mailbox"},
        connectionKey: "watch-mailbox",
        displayName: "Watcher",
        id: "agt_watcher",
        installationId: documentInstallationId,
        kind: "mcp-mailbox",
        principalId: service.id,
        principalKind: "service",
        registeredAt: at(0),
        workingDirectory: "(mcp mailbox)",
      })).id;
    }, 60_000);

    afterEach(async () => {
      await connection.close();
      await fixture.close();
    });

    const mailbox = (now: number) => ({
      agentId,
      now: at(now),
      restrictedScope: {kind: "none"} as const,
    });
    const watch = (maximumWatches = 100) =>
      connection.repository.commentWatches.watch({
        ...mailbox(0),
        artifactId: fixture.artifact.id,
        maximumWatches,
      });
    const claim = (now: number, noticeId: string) =>
      connection.repository.commentWatches.claimNotice({
        ...mailbox(now),
        leaseExpiresAt: at(now + 5 * minute),
        noticeId,
      });
    const waiting = (now: number) =>
      connection.repository.commentWatches.listNotices(mailbox(now));
    const openThread = async (
      created: number,
      {id = `cmt_${created}`, principal = owner} = {},
    ) => {
      await connection.repository.createThread({
        anchor: null,
        artifactId: fixture.artifact.id,
        author: author(principal),
        body: "A comment",
        createdAt: at(created),
        id,
        idempotencyKey: id,
        installationId: documentInstallationId,
        path: null,
        projectId: fixture.artifact.projectId,
        versionId: fixture.artifact.currentVersionId,
      });
      return id;
    };
    const reply = async (threadId: string, created: number) => {
      const id = `rpl_${created}`;
      await connection.repository.createReply({
        artifactId: fixture.artifact.id,
        author: author(owner),
        body: "A reply",
        createdAt: at(created),
        id,
        idempotencyKey: id,
        projectId: fixture.artifact.projectId,
        threadId,
      });
      return id;
    };

    test("comments join one notice, and a report ends only the claimed notice", async () => {
      const {commentWatches} = connection.repository;
      const earlier = await openThread(1);
      expect([await watch(0), await watch(1), await watch(1)])
        .toEqual([false, true, true]);
      await openThread(2, {principal: service});
      const thread = await openThread(3);
      await reply(earlier, 4);
      expect(await waiting(5)).toEqual([{
        artifactId: fixture.artifact.id,
        commentCount: 2,
        createdAt: at(3),
        moreComments: false,
        projectId: fixture.artifact.projectId,
      }]);
      expect(await claim(6, "ntc_first")).toEqual({
        artifactId: fixture.artifact.id,
        comments: [
          {createdAt: at(3), replyId: null, threadId: thread},
          {createdAt: at(4), replyId: "rpl_4", threadId: earlier},
        ],
        id: "ntc_first",
        moreComments: false,
        projectId: fixture.artifact.projectId,
      });

      const later = await openThread(7);
      expect(await commentWatches.holdsNotice(mailbox(8))).toBe(true);
      expect(await claim(8, "ntc_second")).toBeNull();
      const report = () =>
        commentWatches.reportNotice({agentId, noticeId: "ntc_first"});
      expect([await report(), await report()]).toEqual([true, false]);
      expect(await claim(9, "ntc_third")).toMatchObject({
        comments: [{threadId: later}],
      });
    });

    test("an expired claim joins the comments that came later", async () => {
      await watch();
      const first = await openThread(1);
      await claim(2, "ntc_expired");
      const second = await openThread(3);
      const expired = 6 * minute;
      expect(await waiting(expired)).toMatchObject([{commentCount: 2}]);
      expect(await claim(expired, "ntc_again")).toMatchObject({
        comments: [{threadId: first}, {threadId: second}],
      });
      expect(await waiting(expired)).toEqual([]);
      expect(await connection.repository.commentWatches.reportNotice({
        agentId,
        noticeId: "ntc_expired",
      })).toBe(false);
    });

    test("a notice names a limited number of comments and says that more exist", async () => {
      await watch();
      const count = maximumNoticeComments + 1;
      for (let index = 1; index <= count; index += 1) {
        // eslint-disable-next-line no-await-in-loop
        await openThread(index);
      }
      expect(await waiting(count)).toMatchObject([
        {commentCount: maximumNoticeComments, moreComments: true},
      ]);
      const full = await claim(count + 1, "ntc_full");
      expect(full?.comments).toHaveLength(maximumNoticeComments);
      expect(full?.moreComments).toBe(true);
      const late = 6 * minute;
      await openThread(late - 1);
      const merged = await claim(late, "ntc_merged");
      expect(merged?.comments).toEqual(full?.comments);
      expect(merged?.moreComments).toBe(true);
      expect(await waiting(late)).toEqual([]);
    });

    test("deleted comments leave the notice", async () => {
      await watch();
      const thread = await openThread(1);
      const removed = await openThread(2);
      const replyId = await reply(thread, 3);
      const change = {
        artifactId: fixture.artifact.id,
        authorizedByPrincipalId: null,
        deletedAt: at(4),
        principalId: owner.id,
        projectId: fixture.artifact.projectId,
      };
      await connection.repository.deleteThread({...change, threadId: removed});
      await connection.repository.deleteReply({...change, replyId, threadId: thread});
      expect((await claim(5, "ntc_rest"))?.comments)
        .toEqual([{createdAt: at(1), replyId: null, threadId: thread}]);
    });

    test.for(["access", "agent", "artifact", "unwatch"] as const)(
      "the subscription ends with its %s",
      async (cause) => {
        await watch();
        await openThread(1);
        const {id: artifactId, projectId} = fixture.artifact;
        const {repository} = connection;
        switch (cause) {
          case "access":
            await fixture.storage.execute(
              `UPDATE artifacts SET restricted = ${
                name === "Postgres" ? "TRUE" : "1"
              }`,
            );
            await openThread(2);
            break;
          case "agent":
            await repository.disconnectAgent(documentInstallationId, agentId);
            break;
          case "artifact":
            await repository.deleteArtifact({
              artifactId,
              authorizedByPrincipalId: null,
              createdAt: at(2),
              expectedCurrentVersionId: fixture.artifact.currentVersionId,
              idempotencyKey: "watch-delete-artifact",
              inputDigest: "0".repeat(64),
              principalId: owner.id,
              projectId,
            });
            break;
          default:
            await repository.commentWatches.unwatch(service.id, artifactId);
        }
        for (const table of ["comment_watches", "comment_watch_items"]) {
          // eslint-disable-next-line no-await-in-loop
          expect(await fixture.storage.rows(`SELECT * FROM ${table}`)).toEqual([]);
        }
      },
    );

    test("a mailbox loses the notice of an artifact that it cannot read now", async () => {
      await watch();
      await openThread(1);
      await fixture.storage.execute(
        `UPDATE artifacts SET restricted = ${name === "Postgres" ? "TRUE" : "1"}`,
      );
      expect(await claim(2, "ntc_hidden")).toBeNull();
      expect(await fixture.storage.rows("SELECT * FROM comment_watches")).toEqual([]);
    });
  });
}
