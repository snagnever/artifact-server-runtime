import {z} from "zod";

import {connectPage} from "@/page-runtime/connection";
import {
  bridgeProtocolVersion,
  connectMessageType,
  refusePort,
} from "@/page-runtime/protocol";

import {
  performPublicly,
  type PublicArtifact,
  readPublicArtifact,
} from "./public-api.ts";
import "./public-view.css";

/*
 * The public viewer. It shows the current version of a public artifact in a
 * frame and answers its reads of public documents. It uses no session.
 */

const connectSchema = z.object({
  key: z.string().optional(),
  protocol: z.literal(bridgeProtocolVersion),
  type: z.literal(connectMessageType),
}).strict();

/**
 * The page keeps the origin of its version, as at its own address, so its
 * scripts and its browser storage work. It cannot navigate the viewer.
 */
const pagePermissions = [
  "allow-downloads",
  "allow-forms",
  "allow-modals",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-same-origin",
  "allow-scripts",
];

function showPage({id, name, pageUrl}: PublicArtifact): void {
  const frame = document.createElement("iframe");
  frame.allowFullscreen = true;
  frame.sandbox.add(...pagePermissions);
  frame.title = name;
  const pageOrigin = new URL(pageUrl).origin;
  let closeConnection: (() => void) | null = null;

  // The page can open another page of the same version, which offers a new port.
  // Every page of the version can read the same public documents.
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    const [port] = event.ports;
    if (port === undefined || !connectSchema.safeParse(event.data).success) return;
    if (event.source !== frame.contentWindow || event.origin !== pageOrigin) {
      refusePort(port);
      return;
    }
    closeConnection?.();
    closeConnection = connectPage(port, (request) => performPublicly(id, request));
  });

  frame.src = pageUrl;
  document.title = name;
  document.body.replaceChildren(frame);
}

async function start(): Promise<void> {
  const [, , artifactId = ""] = window.location.pathname.split("/");
  try {
    showPage(await readPublicArtifact(decodeURIComponent(artifactId)));
  } catch {
    const status = document.getElementById("status");
    if (status !== null) status.textContent = "This artifact is not available.";
  }
}

void start();
