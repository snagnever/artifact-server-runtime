import {createRuntime, openConnection} from "./page-client.ts";
import {
  bridgeProtocolVersion,
  connectionKeyMetaName,
  connectMessageType,
} from "./protocol.ts";

/*
 * The script that a published page includes from
 * `/.artifactserver/runtime.js`.
 */

/** Offer the port of the page to the window that shows the page. */
function findOffer(): ((port: MessagePort) => void) | null {
  const key = document
    .querySelector(`meta[name="${connectionKeyMetaName}"]`)
    ?.getAttribute("content") ?? null;
  // Review gives its page a key and an opaque origin. A page without both can
  // have a connection only in the public viewer, which shares public documents.
  const mayConnect = key !== null || window.origin !== "null";
  if (!mayConnect || window.parent === window) return null;
  return (port) =>
    window.parent.postMessage(
      {key: key ?? undefined, protocol: bridgeProtocolVersion, type: connectMessageType},
      "*",
      [port],
    );
}

const fileUrl = (fileId: string): string =>
  new URL(`/.artifactserver/files/${encodeURIComponent(fileId)}`, document.baseURI).href;

// Review accepts one port, so a second copy of the script must not open another.
window.artifactServer ??= createRuntime(openConnection(findOffer()), fileUrl);
