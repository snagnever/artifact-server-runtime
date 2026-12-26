import {createHash} from "node:crypto";

import {Redacted} from "effect";
import {describe, expect, test} from "vitest";
import {z} from "zod";

import type {DocumentLimits} from "../../src/core/artifact-data.js";
import type {Principal} from "../../src/core/identity.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import type {DocumentStorage} from "./document-storage.js";

const contractTimeoutMilliseconds = 60_000;

const declaration = {
  capabilities: {files: {read: "member", write: "author"}},
  version: 2,
};
const ada = browserPerson("file-ada");
const ben = browserPerson("file-ben");
const carla = browserPerson("file-carla");

const fileSchema = z.object({
  author: z.string().startsWith("vis_"),
  createdAt: z.string(),
  id: z.string().startsWith("fil_"),
  mediaType: z.string(),
  name: z.string(),
  sha256: z.string(),
  size: z.number(),
}).strict();
const pageSchema = z.object({
  files: z.array(fileSchema),
  nextCursor: z.string().nullable(),
}).strict();
const planSchema = z.object({fileId: z.string(), grant: z.custom<Redacted.Redacted>()}).loose();

const streamOf = (content: string) => new Blob([content]).stream();

/** The operations of one person on the files of one artifact. */
class FileActor {
  readonly #fixture: ArtifactDataFixture;
  readonly #principal: Principal;

  constructor(fixture: ArtifactDataFixture, principal: Principal) {
    this.#fixture = fixture;
    this.#principal = principal;
  }

  delete(fileId: string) {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.deleteFile({...target, fileId}));
  }

  list(limit = 50, cursor: string | null = null) {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.listFiles({...target, cursor, limit}));
  }

  async names(): Promise<readonly string[]> {
    return pageSchema.parse(await this.list()).files.map(({name}) => name);
  }

  plan(name: string, content: string, mediaType = "text/plain") {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.planUpload({
        ...target,
        mediaType,
        name,
        sha256: createHash("sha256").update(content).digest("hex"),
        size: Buffer.byteLength(content),
      }));
  }

  receive(fileId: string, grant: Redacted.Redacted, content: string) {
    return this.#fixture.files(this.#principal, (files, {artifactId}) =>
      files.receiveFile({artifactId, body: streamOf(content), fileId, grant}));
  }

  read(fileId: string) {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.readFile({...target, fileId, maximumBytes: 100, offset: 0}));
  }

  copy(fileId: string) {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.copyFile({...target, fileId, to: target}));
  }

  upload(name: string, content = name, mediaType = "text/plain") {
    return this.#fixture.files(this.#principal, (files, target) =>
      files.uploadFile({...target, body: streamOf(content), mediaType, name}));
  }
}

const usage = async (fixture: ArtifactDataFixture) =>
  z.array(z.object({bytes: z.coerce.number(), files: z.coerce.number()})).parse(
    await fixture.rows(
      "SELECT file_bytes AS bytes, file_count AS files FROM artifact_runtime",
    ),
  );

/** Count the stored records, with the reservations. */
const stored = async (fixture: ArtifactDataFixture) =>
  (await fixture.rows("SELECT file_id FROM artifact_files")).length;

/** Define the rules for uploaded files that every database must follow. */
export function defineUploadedFileContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`uploaded files on ${name}`, () => {
    const withFiles = async (
      limits: Partial<DocumentLimits>,
      check: (fixture: ArtifactDataFixture) => Promise<void>,
    ): Promise<void> => {
      const fixture = await ArtifactDataFixture.start(ada, limits, openStorage);
      try {
        await fixture.declare(ada, declaration);
        await check(fixture);
      } finally {
        await fixture.close();
      }
    };
    test("RTM-017: files are listed from the newest, read, copied, and deleted by their author or a manager", async () => {
      await withFiles({}, async (fixture) => {
        const [owner, author, reader] = [ada, ben, carla]
          .map((person) => new FileActor(fixture, person));
        if (owner === undefined || author === undefined || reader === undefined) {
          throw new Error("The test needs three people.");
        }
        const first = fileSchema.parse(await author.upload("one.txt", "olá", "Text/Plain; charset=x"));
        expect(first).toMatchObject({mediaType: "text/plain", name: "one.txt", size: 4});
        const second = fileSchema.parse(await owner.upload("two.bin", "", "not a type"));
        expect(second).toMatchObject({mediaType: "application/octet-stream", size: 0});
        expect(second.author).not.toBe(first.author);
        const copy = fileSchema.parse(await reader.copy(first.id));
        expect(copy).toMatchObject({name: "one.txt", sha256: first.sha256});
        expect(copy.id).not.toBe(first.id);

        // The order of files with the same time is their ID.
        const newest = [first, second, copy]
          .toSorted((left, right) => {
            const [a, b] = [left, right].map(({createdAt, id}) => `${createdAt}${id}`);
            return (a ?? "") < (b ?? "") ? 1 : -1;
          })
          .map(({id}) => id);
        const page = pageSchema.parse(await reader.list(2));
        expect(page.files.map(({id}) => id)).toEqual(newest.slice(0, 2));
        const last = pageSchema.parse(await reader.list(2, page.nextCursor));
        expect(last.files.map(({id}) => id)).toEqual(newest.slice(2));
        expect(last.nextCursor).toBeNull();
        expect(await reader.list(2, "x")).toBe("InvalidPagination");

        expect(await reader.read(first.id)).toMatchObject({
          content: "olá",
          encoding: "utf8",
          file: first,
          nextOffset: null,
        });
        expect(await reader.delete(first.id)).toBe("DataAccessDenied");
        expect(await author.delete(first.id)).toEqual({existed: true});
        expect(await author.delete(first.id)).toEqual({existed: false});
        expect(await reader.read(first.id)).toBe("FileNotFound");
        expect(await owner.delete(copy.id)).toEqual({existed: true});
        expect(await usage(fixture)).toEqual([{bytes: 0, files: 1}]);

        await fixture.deleteArtifact(ada);
        expect(await stored(fixture)).toBe(0);
      });
    }, contractTimeoutMilliseconds);

    test("RTM-017: a grant sends only the planned bytes one time, and a file that is not complete is not visible", async () => {
      await withFiles({}, async (fixture) => {
        const author = new FileActor(fixture, ben);
        const {fileId, grant} = planSchema.parse(await author.plan("note.txt", "content"));
        expect(await author.names()).toEqual([]);
        expect(await author.read(fileId)).toBe("FileNotFound");
        expect(await author.receive(fileId, Redacted.make("as_upg_other"), "content"))
          .toBe("AuthenticationRequired");
        expect(await author.receive(fileId, grant, "changed")).toBe("UploadedFileMismatch");
        expect(await author.receive(fileId, grant, "content")).toMatchObject({id: fileId});
        expect(await author.receive(fileId, grant, "content")).toBe("AuthenticationRequired");
        expect(await author.names()).toEqual(["note.txt"]);

        const script = "<svg><script>1</script></svg>";
        const refused = planSchema.parse(await author.plan("a.svg", script, "image/svg+xml"));
        expect(await author.receive(refused.fileId, refused.grant, script)).toBe("FileRefused");
        expect(await stored(fixture)).toBe(1);

        const late = planSchema.parse(await author.plan("late.txt", "late"));
        await fixture.execute(
          "UPDATE artifact_files SET upload_expires_at = '2020-01-01T00:00:00.000Z' WHERE upload_expires_at IS NOT NULL",
        );
        expect(await author.receive(late.fileId, late.grant, "late")).toBe("UploadExpired");
        expect(await author.upload("next.txt")).toMatchObject({name: "next.txt"});
        expect(await stored(fixture)).toBe(2);
        expect(await usage(fixture)).toEqual([{bytes: 15, files: 2}]);
      });
    }, contractTimeoutMilliseconds);

    test("RTM-017: the database refuses files above the limits and keeps no record of them", async () => {
      await withFiles({fileBytes: 6, files: 3, filesBytes: 10}, async (fixture) => {
        const author = new FileActor(fixture, ben);
        expect(await author.upload("large", "1234567")).toBe("FileTooLarge");
        expect(await author.plan("large", "1234567")).toBe("FileTooLarge");
        const results = await Promise.all(
          ["a", "b", "c", "d"].map((file) => author.upload(file, "1234")),
        );
        expect(results.filter((result) => result === "DataQuotaExceeded")).toHaveLength(2);
        expect(await usage(fixture)).toEqual([{bytes: 8, files: 2}]);
        expect(await author.upload("e", "12")).toMatchObject({size: 2});
        // The artifact has space for no more files, also without bytes.
        expect(await author.upload("f", "")).toBe("DataQuotaExceeded");
        expect(await stored(fixture)).toBe(3);
        await Promise.all(["../a", "", "a\nb", "\u202Egnp.exe"].map(async (file) => {
          expect(await author.upload(file, "")).toBe("InvalidCapabilityRequest");
        }));
      });
    }, contractTimeoutMilliseconds);

    test("RTM-017: the access levels and the declaration apply to each use", async () => {
      await withFiles({}, async (fixture) => {
        const owner = new FileActor(fixture, ada);
        const reader = new FileActor(fixture, ben);
        const {id} = fileSchema.parse(await owner.upload("a.txt"));
        await fixture.declare(ada, {
          ...declaration,
          capabilities: {files: {read: "manager", write: "manager"}},
        });
        expect(await reader.list()).toBe("DataAccessDenied");
        expect(await reader.read(id)).toBe("DataAccessDenied");
        expect(await reader.upload("b.txt")).toBe("DataAccessDenied");
        expect(await owner.names()).toEqual(["a.txt"]);
        await fixture.declare(ada, {version: 2});
        expect(await owner.list()).toBe("RuntimeNotDeclared");
        await fixture.declare(ada, declaration);
        expect(await reader.names()).toEqual(["a.txt"]);
        await fixture.answer(ben, false);
        expect(await reader.list()).toBe("ConsentRequired");
      });
    }, contractTimeoutMilliseconds);
  });
}
