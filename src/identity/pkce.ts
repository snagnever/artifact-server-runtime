import {base64url} from "jose";

/** The S256 challenge of a PKCE code verifier (RFC 7636, section 4.2). */
export async function pkceChallenge(codeVerifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  return base64url.encode(new Uint8Array(digest));
}
