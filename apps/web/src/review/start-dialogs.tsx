import type {ReactNode} from "react";

import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {t} from "@/language/language";
import {Text} from "@/language/text";

import {connectedAppName} from "./connected-app-name.ts";
import {type ConnectionState, useAiConnections} from "./connection-status.tsx";
import {CopyField} from "./copy-field.tsx";
import {firstRequests} from "./example-page.ts";
import {ConnectSteps} from "./settings-connect.tsx";
import "./start.css";

/** The requests for the first page, each with a button that copies it. */
export function FirstRequests() {
  return (
    <ul aria-label={t("Requests to copy")} className="as-requests">
      {firstRequests().map((request) => (
        <li key={request}>
          <CopyField format="code" label={t("request")} value={request} />
        </li>
      ))}
    </ul>
  );
}

function StartDialog({children, description, onClose, title}: {
  readonly children: ReactNode;
  readonly description?: string | undefined;
  readonly onClose: () => void;
  readonly title: string;
}) {
  return (
    <Dialog onOpenChange={(open) => { if (!open) onClose(); }} open>
      <DialogContent className="as-start-dialog sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** The steps that connect an AI, and then the first requests to it. */
export function ConnectDialog({administrator, connections, firstApp, onClose, requests = true}: {
  readonly administrator: boolean;
  readonly connections: ConnectionState;
  readonly firstApp?: string;
  readonly onClose: () => void;
  /** A page that opened the dialog has its own next step. */
  readonly requests?: boolean;
}) {
  const {arrived} = connections;
  if (arrived !== null) {
    return (
      <StartDialog
        description={requests ? t("Copy a request, send it to your AI, and change what you want.") : undefined}
        onClose={onClose}
        title={t("{name} is connected.", {name: connectedAppName(arrived.app)})}
      >
        {requests ? <FirstRequests /> : null}
        <button className="as-button as-button--primary" onClick={onClose} type="button">
          {requests ? t("Done") : t("Return to the page")}
        </button>
      </StartDialog>
    );
  }
  return (
    <StartDialog
      description={t("Your AI can then publish pages here, change them, and read your comments.")}
      onClose={onClose}
      title={t("Connect your AI")}
    >
      <ConnectSteps administrator={administrator} connections={connections} firstApp={firstApp} />
    </StartDialog>
  );
}

/** The differences that the documentation of Claude confirms on the date in the text. */
function differences() {
  return [
    {
      claude: t("Claude, with a claude.ai account"),
      here: t("Claude, Codex, OpenCode, or another AI with MCP"),
      topic: t("Who creates and changes the page"),
    },
    {
      claude: "Claude",
      here: t("The AI that you mention, such as @claude or @codex"),
      topic: t("Who answers a comment"),
    },
    {
      claude: t("No. People outside the organization sign in to Claude first"),
      here: t("Yes, if the owner allows it"),
      topic: t("Read the saved data without an account"),
    },
    {
      claude: t("On the servers of Anthropic"),
      here: t("In your workspace, or on your own server with the open code"),
      topic: t("Where the page is"),
    },
  ];
}

/** What is different from Claude Artifacts, and what both have. */
export function CompareDialog({onClose, onConnect}: {
  readonly onClose: () => void;
  readonly onConnect: () => void;
}) {
  return (
    <StartDialog onClose={onClose} title={t("What is different from Claude Artifacts")}>
      <table className="as-compare">
        <thead>
          <tr>
            <th scope="col"><span className="as-visually-hidden">{t("Topic")}</span></th>
            <th scope="col">Claude Artifacts</th>
            <th scope="col">Artifact Lib</th>
          </tr>
        </thead>
        <tbody>
          {differences().map(({claude, here, topic}) => (
            <tr key={topic}>
              <th scope="row">{topic}</th>
              <td data-product="Claude Artifacts">{claude}</td>
              <td data-product="Artifact Lib">{here}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="as-compare__both">
        <Text
          message="Both keep data, update the page live, and accept comments. Checked in the {documentation} on December 30, 2026."
          values={{
            documentation: (
              <a href="https://code.claude.com/docs/en/artifacts" rel="noreferrer" target="_blank">
                {t("documentation of Claude")}
              </a>
            ),
          }}
        />
      </p>
      <button className="as-button as-button--primary" onClick={onConnect} type="button">{t("Connect AI")}</button>
    </StartDialog>
  );
}

/** One of the two dialogs, for a page that asked for it. */
export function PageStartDialog({administrator, onChange, shows}: {
  readonly administrator: boolean;
  readonly onChange: (shows: "compare" | "connect" | null) => void;
  readonly shows: "compare" | "connect";
}) {
  const connections = useAiConnections(shows === "connect");
  const close = (): void => onChange(null);
  return shows === "connect" ? (
    <ConnectDialog administrator={administrator} connections={connections} onClose={close} requests={false} />
  ) : <CompareDialog onClose={close} onConnect={() => onChange("connect")} />;
}
