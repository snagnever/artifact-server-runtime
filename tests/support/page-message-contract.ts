import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {type PageMessageContent} from "../../src/core/model.js";
import {ArtifactDataFixture, browserPerson, serviceKey} from "./artifact-data.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type DocumentStorageConnection,
} from "./document-storage.js";

const owner = browserPerson("message-owner");
const service = serviceKey("message-service", []);
const at = (minute: number) => `2026-12-26T12:0${minute}:00.000Z`;

/** Define the storage behavior of messages from a page for one database. */
export function definePageMessageContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`messages of a page on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connection: DocumentStorageConnection;
    let agentId: string;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      connection = await fixture.storage.connect();
      agentId = (await connection.repository.registerAgent({
        agentSessionId: null,
        capabilities: {beacon: false, evidence: "mailbox"},
        connectionKey: "message-mailbox",
        displayName: "Robot",
        id: "agt_robot",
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

    const contentWith = (text: string): PageMessageContent => ({
      artifactId: fixture.artifact.id,
      artifactName: fixture.artifact.name,
      kind: "page_message",
      text,
      versionId: fixture.artifact.currentVersionId,
      versionNumber: 1,
    });
    const send = (text: string, id = "dsp_message") =>
      connection.repository.createDispatch({
        agentDisplayName: "Robot",
        agentId,
        content: contentWith(text),
        createdAt: at(1),
        id,
        idempotencyKey: "message-key",
        installationId: documentInstallationId,
        note: null,
        projectId: fixture.artifact.projectId,
        restrictedScope: {kind: "none"},
        sender: {
          authorizedByPrincipalId: null,
          displayName: owner.displayName,
          principalId: owner.id,
          principalKind: owner.kind,
        },
        threadIds: [],
      });
    const report = {
      dispatchId: "dsp_message",
      installationId: documentInstallationId,
    };

    test("RTM-020: a message keeps its text, a second send replays it, and the delivery completes it", async () => {
      const {repository} = connection;
      const text = "Line 1\n\"quoted\" 'text' é 🙂";
      expect(await send(text)).toMatchObject({
        dispatch: {content: contentWith(text), state: "queued", threadIds: []},
        replayed: false,
      });
      expect(await send(text, "dsp_second")).toMatchObject({
        dispatch: {id: "dsp_message"},
        replayed: true,
      });
      await expect(send("Another text", "dsp_third"))
        .rejects.toMatchObject({_tag: "IdempotencyConflict"});
      expect(await repository.claimNextDispatch(agentId, at(2), true, {kind: "all"}))
        .toMatchObject({content: contentWith(text), id: "dsp_message", state: "claimed"});
      expect(await repository.markDelivered({...report, agentId, deliveredAt: at(3)}))
        .toMatchObject({addressedAt: at(3), deliveredAt: at(3), state: "addressed"});
      await expect(
        repository.markFailed({...report, agentId, failedAt: at(4), reason: "Too late"}),
      ).rejects.toMatchObject({_tag: "DispatchStateConflict"});
    });

    test("RTM-020: a failed message returns no thread, and the deletion of the artifact deletes every message", async () => {
      const {repository} = connection;
      await send("Do this");
      await repository.claimNextDispatch(agentId, at(2), true, {kind: "all"});
      expect(await repository.markFailed({
        ...report,
        agentId,
        failedAt: at(3),
        reason: "I cannot do this",
      })).toMatchObject({failureReason: "I cannot do this", state: "failed"});
      await fixture.deleteArtifact(owner);
      expect(await fixture.rows("SELECT id FROM agent_dispatches")).toEqual([]);
    });
  });
}
