import {z} from "zod";

import {type Message, startLanguage, t, template} from "@/language/language";
import {PageConfirmations} from "@/page-runtime/confirmations";
import {connectPage} from "@/page-runtime/connection";
import {
  bridgeProtocolVersion,
  connectMessageType,
  refusePort,
} from "@/page-runtime/protocol";
import {PageWatches} from "@/page-runtime/watches";

import {downloadQuestion} from "./download-question.ts";
import {
  performPublicly,
  type PublicArtifact,
  publicWatchSource,
  readPublicArtifact,
} from "./public-api.ts";
import "./public-view.css";

/*
 * The public viewer. It shows the current version of a public artifact in a
 * frame, answers its reads of public documents, and saves its files after a
 * confirmation. It uses no session.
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

function showPage(artifact: PublicArtifact): void {
  const {name, opensAsOwner, pageUrl, reportUrl, reviewUrl} = artifact;
  const frame = document.createElement("iframe");
  frame.allowFullscreen = true;
  // At its own address, a page can use its buttons that copy text.
  frame.allow = "clipboard-write";
  frame.sandbox.add(...pagePermissions);
  frame.title = name;
  const pageOrigin = new URL(pageUrl).origin;
  const question = document.createElement("div");
  const confirmations = new PageConfirmations((open) => {
    // Without an account, a file is the only thing that a page can offer.
    question.replaceChildren(...open?.question.kind === "download"
      ? [downloadQuestion(open.question.file, open.answer)]
      : []);
  });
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
    confirmations.withdraw();
    closeConnection = connectPage(port, (send) => {
      const watches = new PageWatches(publicWatchSource(artifact), send);
      return {
        close: () => watches.close(),
        perform: (request) => performPublicly(artifact, request, confirmations, watches),
      };
    });
  });

  // The page opens at the name of the address, also when the person changes it.
  const showNamedView = (): void => {
    frame.src = `${pageUrl}${window.location.hash}`;
  };
  showNamedView();
  window.addEventListener("hashchange", showNamedView);
  document.title = name;
  document.body.replaceChildren(
    ...reviewUrl === null ? [] : [reviewNotice(reviewUrl, opensAsOwner)],
    question,
    frame,
    ...reportUrl === null ? [] : [reportLink(reportUrl)],
  );
}

/** Let each visitor report the page. The page itself cannot hide this link. */
function reportLink(reportUrl: string): HTMLElement {
  const footer = document.createElement("footer");
  const link = document.createElement("a");
  link.href = reportUrl;
  link.rel = "noreferrer";
  // The page stays open, so the visitor can look at it again.
  link.target = "_blank";
  link.textContent = t("Report this page");
  footer.append(link);
  return footer;
}

/** Tell the person where the page has the data that the viewer refuses. */
function reviewNotice(reviewUrl: string, opensAsOwner: boolean): HTMLElement {
  const notice = document.createElement("p");
  notice.className = "review-notice";
  const link = document.createElement("a");
  link.href = reviewUrl;
  link.textContent = t("Open in Artifact Lib");
  // Another site can embed the viewer, but not Review.
  link.target = "_top";
  const message: Message = opensAsOwner
    ? "You are on the computer of this server. {link} as the owner."
    : "Some data of this page needs a sign-in. {link}";
  const [before = "", after = ""] = template(message).split("{link}", 2);
  notice.append(before, link, after);
  return notice;
}

async function start(): Promise<void> {
  const [, , artifactId = ""] = window.location.pathname.split("/");
  const language = startLanguage();
  try {
    const artifact = await readPublicArtifact(
      decodeURIComponent(artifactId),
      new URLSearchParams(window.location.search).get("path"),
    );
    await language;
    showPage(artifact);
  } catch {
    await language;
    const status = document.getElementById("status");
    if (status !== null) status.textContent = t("This artifact is not available.");
  }
}

void start();
