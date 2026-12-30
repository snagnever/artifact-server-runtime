import {crc32} from "node:zlib";

const utf8Flag = 0x0800;
const zipVersion = 20;
const dosEpochDate = 0x0021;
const unixHost = 3;
/** A regular file that its owner changes and all users read. */
const regularFileMode = 0o100_644;

/** One file of a small archive. */
export interface StoredZipFile {
  readonly bytes: Uint8Array;
  readonly path: string;
}

/**
 * Write some small files as one ZIP archive without compression. The same files
 * always give the same bytes. The archive of a version has its own writer, because
 * that one streams files of any size.
 */
export function createStoredZip(files: readonly StoredZipFile[]): Uint8Array<ArrayBuffer> {
  const local: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const {bytes, path} of files) {
    const name = Buffer.from(path, "utf8");
    // Both headers have these fields in the same order.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(zipVersion, 0);
    common.writeUInt16LE(utf8Flag, 2);
    common.writeUInt16LE(dosEpochDate, 8);
    common.writeUInt32LE(crc32(bytes), 10);
    common.writeUInt32LE(bytes.byteLength, 14);
    common.writeUInt32LE(bytes.byteLength, 18);
    common.writeUInt16LE(name.byteLength, 22);
    const header = Buffer.concat([Buffer.from("PK\u0003\u0004"), common, name]);
    local.push(header, bytes);

    const place = Buffer.alloc(14);
    place.writeUInt32LE(regularFileMode * 0x1_0000, 6);
    place.writeUInt32LE(offset, 10);
    directory.push(
      Buffer.from("PK\u0001\u0002"),
      Buffer.from([zipVersion, unixHost]),
      common,
      place,
      name,
    );
    offset += header.byteLength + bytes.byteLength;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(entries.byteLength, 8);
  end.writeUInt32LE(offset, 12);
  return new Uint8Array(
    Buffer.concat([...local, entries, Buffer.from("PK\u0005\u0006"), end]),
  );
}
