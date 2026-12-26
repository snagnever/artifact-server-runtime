/*
 * The build puts this file in the place of `node:crypto`. The server rules of
 * the page test compare two hashes only with each other, so they need no
 * cryptographic hash, and a browser has no synchronous one.
 */

/** A short text that differs for different inputs in a test. */
export function createHash(_algorithm: string) {
  let state = 0xCB_F2_9C_E4_84_22_23_25n;
  const hash = {
    digest: (_encoding: string): string => state.toString(16).padStart(16, "0"),
    update: (text: string) => {
      for (const byte of new TextEncoder().encode(text)) {
        state = BigInt.asUintN(64, (state ^ BigInt(byte)) * 0x1_00_00_00_01_B3n);
      }
      return hash;
    },
  };
  return hash;
}
