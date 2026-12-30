import {Effect} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {ArtifactManagementService} from "../../src/application/artifact-management.js";
import {membershipRoles} from "../../src/core/identity.js";
import type {AccessSetting} from "../../src/core/model.js";
import {
  type PublicLinkBlockSource,
  publicLinkBlockSources,
} from "../../src/core/public-link-block.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import type {DocumentStorage, DocumentStorageConnection} from "./document-storage.js";

const owner = browserPerson("link-owner");
const administrator = browserPerson("link-administrator", membershipRoles.administrator);
const startedAt = Date.parse("2026-12-30T12:00:00.000Z");
const at = (minutes: number) => new Date(startedAt + minutes * 60_000).toISOString();
const {administrator: byAdministrator, service: byService} = publicLinkBlockSources;

/** Define the storage behavior of the blocks of public links for one database. */
export function definePublicLinkBlockContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`AUTH-046: blocks of public links on ${name}`, {timeout: 60_000}, () => {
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

    const blocks = () => connection.repository.publicLinkBlocks;
    const change = (source: PublicLinkBlockSource, minutes: number, page = fixture) => ({
      artifactId: page.artifact.id,
      changedAt: at(minutes),
      principalId: source === byService ? null : administrator.id,
      projectId: page.artifact.projectId,
      source,
    });
    const setAccess = async (
      accessSetting: AccessSetting,
      person = owner,
    ): Promise<string> => {
      const {currentVersionId, id, projectId} = fixture.artifact;
      return fixture.attempt(ArtifactManagementService.use((management) =>
        management.changeAccess({
          accessSetting,
          artifactId: id,
          expectedCurrentVersionId: currentVersionId,
          idempotencyKey: `access-${crypto.randomUUID()}`,
          principal: person,
          projectId,
        })
      ).pipe(Effect.map(({artifact}) => artifact.accessSetting)));
    };
    const storedAccess = async () => (await fixture.storage.rows(
      `SELECT access_setting FROM artifacts WHERE id = '${fixture.artifact.id}'`,
    ))[0]?.["access_setting"];
    const listed = async () => (await blocks().list({cursor: null, limit: 10})).items
      .map(({artifactId, source}) => ({artifactId, source}));

    test("a block closes the link, and nobody opens it until the block ends", async () => {
      expect(await setAccess("public_link")).toBe("public_link");
      expect(await blocks().block(change(byAdministrator, 1))).toBe(true);
      expect(await storedAccess()).toBe("account_required");
      // The same command again changes nothing.
      expect(await blocks().block(change(byAdministrator, 2))).toBe(true);
      expect((await blocks().list({cursor: null, limit: 10})).items).toEqual([{
        artifactId: fixture.artifact.id,
        artifactName: fixture.artifact.name,
        blockedAt: at(1),
        projectId: fixture.artifact.projectId,
        projectName: expect.any(String),
        source: byAdministrator,
      }]);

      expect(await setAccess("public_link")).toBe("PublicLinkBlocked");
      expect(await setAccess("public_link", administrator)).toBe("PublicLinkBlocked");
      // The other settings still work.
      expect(await setAccess("restricted")).toBe("restricted");
      expect(await setAccess("account_required")).toBe("account_required");

      expect(await blocks().unblock(change(byAdministrator, 3))).toBe("unblocked");
      expect(await storedAccess()).toBe("account_required");
      expect(await blocks().unblock(change(byAdministrator, 4))).toBe("not_blocked");
      expect(await listed()).toEqual([]);
      expect(await setAccess("public_link")).toBe("public_link");

      // The block that ended stays as a record.
      expect(await fixture.storage.rows(
        "SELECT blocked_at, ended_at, ended_by_principal_id FROM public_link_blocks",
      )).toEqual([{
        blocked_at: at(1),
        ended_at: at(3),
        ended_by_principal_id: administrator.id,
      }]);
    });

    test("only the operator ends a block of the operator, which replaces the block of an admin", async () => {
      expect(await blocks().block(change(byAdministrator, 1))).toBe(true);
      expect(await blocks().block(change(byService, 2))).toBe(true);
      const ofService = [{artifactId: fixture.artifact.id, source: byService}];
      expect(await listed()).toEqual(ofService);
      // An admin does not replace it.
      expect(await blocks().block(change(byAdministrator, 3))).toBe(true);
      expect(await blocks().unblock(change(byAdministrator, 4))).toBe("other_source");
      expect(await listed()).toEqual(ofService);
      expect(await setAccess("public_link")).toBe("PublicLinkBlocked");
      expect(await blocks().unblock(change(byService, 5))).toBe("unblocked");
      expect(await listed()).toEqual([]);
    });

    test("the list has pages, and an unknown or deleted artifact has no block", async () => {
      const second = await fixture.sibling(owner);
      const third = await fixture.sibling(owner);
      for (const [minutes, page] of [fixture, second, third].entries()) {
        // eslint-disable-next-line no-await-in-loop -- The blocks have an order.
        await blocks().block(change(byAdministrator, minutes, page));
      }
      const first = await blocks().list({cursor: null, limit: 2});
      expect(first.items.map(({artifactId}) => artifactId))
        .toEqual([third.artifact.id, second.artifact.id]);
      const next = await blocks().list({cursor: first.nextCursor, limit: 2});
      expect(next.items.map(({artifactId}) => artifactId)).toEqual([fixture.artifact.id]);
      expect(next.nextCursor).toBeNull();

      const unknown = {...change(byAdministrator, 9), artifactId: "art_unknown"};
      expect(await blocks().block(unknown)).toBe(false);
      expect(await blocks().unblock(unknown)).toBe("not_blocked");
      const otherProject = {...change(byAdministrator, 9), projectId: "prj_unknown"};
      expect(await blocks().block(otherProject)).toBe(false);
      await second.deleteArtifact(owner);
      expect(await blocks().block(change(byAdministrator, 9, second))).toBe(false);
      expect(await listed()).toHaveLength(2);
    });

    test("a person who opens the link at the same time never leaves a blocked page public", async () => {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop -- Each attempt is one race.
        await Promise.all([
          setAccess("public_link"),
          blocks().block(change(byAdministrator, attempt)),
        ]);
        // eslint-disable-next-line no-await-in-loop -- Read the state after the race.
        expect(await storedAccess()).toBe("account_required");
        // eslint-disable-next-line no-await-in-loop -- Prepare the next race.
        await blocks().unblock(change(byAdministrator, attempt));
      }
    });
  });
}
