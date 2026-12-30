import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {
  agentMentionWaitMilliseconds,
  answerLabel,
  type NewMention,
  type WaitingMention,
  type WaitingMentionFilter,
} from "../../src/core/comment-mention.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type DocumentStorageConnection,
} from "./document-storage.js";

const owner = browserPerson("mention-owner");
const startedAt = Date.parse("2026-12-29T12:00:00.000Z");
const minute = 60_000;
const at = (milliseconds: number) => new Date(startedAt + milliseconds).toISOString();
const readsAll = {kind: "all"} as const;
const claude: NewMention = {kind: "agent", label: "claude", target: "claude"};
const bruno: NewMention = {kind: "member", label: "Bruno", target: "bruno"};
const author = {
  authorizedByPrincipalId: null,
  displayName: owner.displayName,
  principalId: owner.id,
  principalKind: owner.kind,
};

/** Define the storage behavior of mentions in comments for one database. */
export function defineCommentMentionContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`CMT-024: mentions in comments on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connection: DocumentStorageConnection;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      connection = await fixture.storage.connect();
    }, 60_000);

    afterEach(async () => {
      await connection.close();
      await fixture.close();
    });

    const mentions = () => connection.repository.commentMentions;
    const registerAgent = async (id: string, now = 0) => {
      await connection.repository.registerAgent({
        agentSessionId: null,
        capabilities: {beacon: false, evidence: "mailbox"},
        connectionKey: id,
        displayName: id,
        id,
        installationId: documentInstallationId,
        kind: "mcp-mailbox",
        principalId: `service:${id}`,
        principalKind: "service",
        registeredAt: at(now),
        workingDirectory: "(mcp mailbox)",
      });
      return id;
    };
    const openThread = async (created: number, saved: readonly NewMention[] = []) => {
      const id = `cmt_${created}`;
      await connection.repository.createThread({
        anchor: {originalText: "The passage"},
        artifactId: fixture.artifact.id,
        author,
        body: `Comment ${created}`,
        createdAt: at(created),
        id,
        idempotencyKey: id,
        installationId: documentInstallationId,
        path: null,
        projectId: fixture.artifact.projectId,
        versionId: fixture.artifact.currentVersionId,
      });
      await save(id, id, created, saved);
      return id;
    };
    const reply = async (
      threadId: string,
      created: number,
      saved: readonly NewMention[] = [],
    ) => {
      const id = `rpl_${created}`;
      await connection.repository.createReply({
        artifactId: fixture.artifact.id,
        author: {...author, authorizedByPrincipalId: "administrator"},
        body: `Reply ${created}`,
        createdAt: at(created),
        id,
        idempotencyKey: id,
        projectId: fixture.artifact.projectId,
        threadId,
      });
      await save(threadId, id, created, saved);
      return id;
    };
    const save = (
      threadId: string,
      commentId: string,
      created: number,
      saved: readonly NewMention[],
    ) =>
      mentions().save({
        artifactId: fixture.artifact.id,
        commentId,
        createdAt: at(created),
        mentions: saved,
        threadId,
      });
    const waiting = (now: number, filter: Partial<WaitingMentionFilter> = {}) =>
      mentions().listWaiting({
        idleAgentId: null,
        limit: 10,
        names: ["agent", "claude"],
        now: at(now),
        onlyAuthorId: null,
        otherThanAuthorId: null,
        restrictedScope: readsAll,
        ...filter,
      });
    const waitingIds = async (now: number, filter: Partial<WaitingMentionFilter> = {}) =>
      (await waiting(now, filter)).map(({commentId}) => commentId);
    const firstWaiting = async (now: number): Promise<WaitingMention> => {
      const [mention] = await waiting(now);
      if (mention === undefined) throw new Error("No mention waits.");
      return mention;
    };
    const assign = (agentId: string, now: number, mention: WaitingMention) =>
      mentions().assign({
        agentDisplayName: agentId,
        agentId,
        assignedAt: at(now),
        content: {
          artifactId: mention.artifactId,
          artifactName: mention.artifactName,
          kind: "comment_mention",
          label: mention.label,
          path: null,
          quote: null,
          replyId: null,
          text: mention.body,
          threadId: mention.threadId,
          versionId: mention.versionId,
          versionNumber: mention.versionNumber,
        },
        dispatchId: `dsp_${agentId}_${now}`,
        mention,
      });
    const claim = (agentId: string, now: number) =>
      connection.repository.claimNextDispatch(agentId, at(now), true, readsAll);
    const own = (memberId = "bruno") =>
      mentions().listForMember({memberId, restrictedScope: readsAll});
    const change = (deleted: number) => ({
      artifactId: fixture.artifact.id,
      authorizedByPrincipalId: null,
      deletedAt: at(deleted),
      principalId: owner.id,
      projectId: fixture.artifact.projectId,
    });
    const restrict = () => fixture.storage.execute(
      `UPDATE artifacts SET restricted = ${name === "Postgres" ? "TRUE" : "1"}`,
    );

    test("a member reads the comments that mention them, with the newest first", async () => {
      const thread = await openThread(1, [bruno, claude]);
      const answer = await reply(thread, 2, [bruno]);
      await openThread(3);
      const {items, unread} = await own();
      expect(unread).toBe(2);
      expect(items).toEqual([
        {
          artifactId: fixture.artifact.id,
          artifactName: fixture.artifact.name,
          author: {...author, authorizedByPrincipalId: "administrator"},
          body: "Reply 2",
          commentId: answer,
          createdAt: at(2),
          label: "Bruno",
          projectId: fixture.artifact.projectId,
          readAt: null,
          reason: "mention",
          threadId: thread,
          versionId: fixture.artifact.currentVersionId,
        },
        expect.objectContaining({author, body: "Comment 1", commentId: thread}),
      ]);

      await mentions().markRead({commentId: answer, memberId: "bruno", readAt: at(4)});
      expect((await own()).items.map(({readAt}) => readAt)).toEqual([at(4), null]);
      await mentions().markRead({commentId: null, memberId: "carla", readAt: at(5)});
      expect((await own()).unread).toBe(1);
      await mentions().markRead({commentId: null, memberId: "bruno", readAt: at(6)});
      expect((await own()).items.map(({readAt}) => readAt)).toEqual([at(4), at(6)]);
      expect(await own("carla")).toEqual({items: [], unread: 0});
    });

    test("an edit keeps the state of a mention that stays and removes the others", async () => {
      const thread = await openThread(1, [bruno, claude]);
      await mentions().markRead({commentId: null, memberId: "bruno", readAt: at(2)});
      await save(thread, thread, 3, [{...bruno, label: "Bruno Lima"}]);
      expect((await own()).items).toMatchObject([
        {createdAt: at(1), label: "Bruno Lima", readAt: at(2)},
      ]);
      expect(await waitingIds(4)).toEqual([]);

      await save(thread, thread, 5, [claude]);
      expect((await own()).items).toEqual([]);
      const agent = await registerAgent("claude");
      expect(await assign(agent, 6, await firstWaiting(6))).toBe(true);
      await save(thread, thread, 7, []);
      expect(await mentions().listForArtifact(fixture.artifact.id)).toEqual([{
        ...claude,
        answered: false,
        commentId: thread,
        createdAt: at(5),
        dispatch: {agentDisplayName: agent, failureReason: null, state: "queued"},
        threadId: thread,
      }]);
      await save(thread, "rpl_unknown", 8, [bruno]);
      expect((await own()).items).toEqual([]);
    });

    test("CMT-028: a reply gives one notice to the author of the comment, which an edit keeps", async () => {
      const answered: NewMention = {kind: "member", label: answerLabel, target: owner.id};
      const thread = await openThread(1);
      const answer = await reply(thread, 2, [answered, bruno]);
      const notices = async () =>
        (await own(owner.id)).items.map(({commentId, label, readAt, reason}) =>
          [commentId, reason, label, readAt]);
      expect(await notices()).toEqual([[answer, "reply", "", null]]);
      expect((await own(owner.id)).unread).toBe(1);
      // The text has no name to mark, so the comments show only the mention.
      expect(await mentions().listForArtifact(fixture.artifact.id))
        .toMatchObject([{label: "Bruno"}]);

      await save(thread, answer, 3, []);
      expect(await notices()).toEqual([[answer, "reply", "", null]]);
      expect((await own()).items).toEqual([]);
      await mentions().markRead({commentId: answer, memberId: owner.id, readAt: at(4)});
      await save(thread, answer, 5, [{...answered, label: "Olga"}]);
      expect(await notices()).toEqual([[answer, "mention", "Olga", at(4)]]);
      await save(thread, answer, 6, [bruno]);
      expect(await notices()).toEqual([[answer, "reply", "", at(4)]]);
      // A comment that is not a reply keeps no notice.
      await save(thread, thread, 7, [{...answered, label: "Olga"}]);
      await save(thread, thread, 8, []);
      expect(await notices()).toHaveLength(1);
      await connection.repository.deleteReply({...change(9), replyId: answer, threadId: thread});
      expect(await own(owner.id)).toEqual({items: [], unread: 0});
    });

    test("a deleted comment has no mention", async () => {
      const thread = await openThread(1, [bruno, claude]);
      const answer = await reply(thread, 2, [bruno, claude]);
      const removed = await openThread(3, [bruno, claude]);
      await connection.repository.deleteReply({
        ...change(4),
        replyId: answer,
        threadId: thread,
      });
      await connection.repository.deleteThread({...change(4), threadId: removed});
      expect((await own()).items.map(({commentId}) => commentId)).toEqual([thread]);
      expect(await waitingIds(5)).toEqual([thread]);
      expect(await mentions().listForArtifact(fixture.artifact.id)).toHaveLength(2);
    });

    test("one agent gets a mention, and the comment stays without a dispatch", async () => {
      const thread = await openThread(1, [claude]);
      const later = await openThread(2, [claude]);
      const [first, second] = [await registerAgent("first"), await registerAgent("second")];
      const mention = await firstWaiting(3);
      expect(mention).toMatchObject({
        anchorJson: JSON.stringify({originalText: "The passage"}),
        body: "Comment 1",
        commentId: thread,
        target: "claude",
        versionNumber: 1,
      });
      const other = await fixture.storage.connect();
      try {
        const results = await Promise.all([
          assign(first, 3, mention),
          other.repository.commentMentions.assign({
            agentDisplayName: second,
            agentId: second,
            assignedAt: at(3),
            content: {
              artifactId: mention.artifactId,
              artifactName: mention.artifactName,
              kind: "comment_mention",
              label: mention.label,
              path: null,
              quote: null,
              replyId: null,
              text: mention.body,
              threadId: mention.threadId,
              versionId: mention.versionId,
              versionNumber: mention.versionNumber,
            },
            dispatchId: "dsp_second",
            mention,
          }),
        ]);
        expect(results.toSorted((left, right) => Number(left) - Number(right)))
          .toEqual([false, true]);
        const winner = results[0] ? first : second;
        const claimed = await claim(winner, 4);
        expect(claimed).toMatchObject({
          content: {kind: "comment_mention", threadId: thread},
          sender: author,
          threadIds: [],
        });
        // The holder of a claim gets no other mention, and another agent does.
        expect(await waitingIds(5, {idleAgentId: winner})).toEqual([]);
        expect(await waitingIds(5, {idleAgentId: winner === first ? second : first}))
          .toEqual([later]);
        const delivered = await connection.repository.markDelivered({
          agentId: winner,
          deliveredAt: at(6),
          dispatchId: claimed?.id ?? "",
          installationId: documentInstallationId,
        });
        expect(delivered.state).toBe("addressed");
        expect(await waitingIds(7, {idleAgentId: winner})).toEqual([later]);
      } finally {
        await other.close();
      }
    });

    test("a mention waits again after its agent stops, and not after a report", async () => {
      const thread = await openThread(1, [claude]);
      const gone = await registerAgent("gone");
      await assign(gone, 2, await firstWaiting(2));
      const lost = await claim(gone, 3);
      expect(await waitingIds(14 * minute)).toEqual([]);
      const late = 16 * minute;
      expect(await waitingIds(late)).toEqual([thread]);
      const next = await registerAgent("next", late);
      expect(await assign(next, late, await firstWaiting(late))).toBe(true);
      expect(await claim(next, late)).toMatchObject({content: {threadId: thread}});
      // The first agent returns, and its old claim does not come back.
      expect(await claim(gone, late + 1)).toBeNull();
      expect(await connection.repository.findDispatch(
        documentInstallationId,
        lost?.id ?? "",
        at(late + 2),
      )).toMatchObject({failureReason: "agent_unavailable", state: "failed"});

      await connection.repository.markFailed({
        agentId: next,
        dispatchId: `dsp_next_${late}`,
        failedAt: at(late + 3),
        installationId: documentInstallationId,
        reason: "The agent cannot do it.",
      });
      expect(await waitingIds(2 * late)).toEqual([]);
    });

    test("CMT-033: the reply of an agent answers an earlier mention of one agent", async () => {
      const thread = await openThread(1, [claude]);
      const both = await openThread(2, [claude, {kind: "agent", label: "codex", target: "codex"}]);
      const answers = async () => (await mentions().listForArtifact(fixture.artifact.id))
        .map(({answered, commentId}) => [commentId, answered]);
      await reply(both, 3);
      expect(await waitingIds(4)).toEqual([thread, both]);
      const mention = await firstWaiting(4);
      const answer = await reply(thread, 5);
      expect(await waitingIds(6)).toEqual([both]);
      expect(await assign(await registerAgent("claude"), 6, mention)).toBe(false);
      expect(await answers()).toEqual(expect.arrayContaining([[thread, true], [both, false]]));

      // An agent does not answer its own comment.
      const asked = await reply(thread, 7, [claude]);
      await reply(thread, 8);
      expect(await answers()).toEqual(expect.arrayContaining([[thread, true], [asked, false]]));
      await connection.repository.deleteReply({...change(9), replyId: answer, threadId: thread});
      expect(await waitingIds(10)).toEqual([both, asked]);
    });

    test("only an open comment that the agent can read waits, for a limited time", async () => {
      const thread = await openThread(1, [claude]);
      expect(await waitingIds(2, {names: ["agent", "codex"]})).toEqual([]);
      expect(await waitingIds(2, {names: []})).toEqual([]);
      expect(await waitingIds(2, {onlyAuthorId: "bruno"})).toEqual([]);
      expect(await waitingIds(2, {onlyAuthorId: owner.id})).toEqual([thread]);
      expect(await waitingIds(2, {otherThanAuthorId: owner.id})).toEqual([]);
      expect(await waitingIds(agentMentionWaitMilliseconds)).toEqual([thread]);
      expect(await waitingIds(agentMentionWaitMilliseconds + 2)).toEqual([]);

      const mention = await firstWaiting(2);
      const agent = await registerAgent("claude");
      const setState = (state: "open" | "resolved") =>
        connection.repository.updateThread({
          ...change(3),
          anchor: null,
          body: null,
          state: state === "open"
            ? {resolvedAt: null, resolvedBy: null, state}
            : {resolvedAt: at(3), resolvedBy: author, state},
          threadId: thread,
          updatedAt: at(3),
        });
      await setState("resolved");
      expect(await waitingIds(4)).toEqual([]);
      expect(await assign(agent, 4, mention)).toBe(false);
      await setState("open");
      expect(await waitingIds(4)).toEqual([thread]);

      await restrict();
      expect(await waitingIds(5, {restrictedScope: {kind: "none"}})).toEqual([]);
      expect(await mentions().listForMember({
        memberId: "bruno",
        restrictedScope: {kind: "owned", principalId: "bruno"},
      })).toEqual({items: [], unread: 0});
      expect(await waitingIds(5, {
        restrictedScope: {kind: "owned", principalId: owner.id},
      })).toEqual([thread]);
    });
  });
}
