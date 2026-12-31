import {XIcon} from "lucide-react";
import {lazy, Suspense, useState} from "react";

import type {Principal} from "@/api/client";
import {Icon} from "@/components/icon";
import {t} from "@/language/language";

import {isDirectAdministrator} from "./artifact-ownership.ts";
import {useAiConnections} from "./connection-status.tsx";
import {closeConnectCall, closedConnectCall} from "./first-visit.ts";
import "./connect-call.css";

const ConnectDialog = lazy(async () => ({default: (await import("./start-dialogs.tsx")).ConnectDialog}));

/** The call in the library, for a person who never connected an AI. */
export function ConnectCall({principal}: {readonly principal: Principal}) {
  const [closed, setClosed] = useState(() => closedConnectCall(principal));
  const [connecting, setConnecting] = useState(false);
  const connections = useAiConnections(connecting);
  const dialog = connecting ? (
    <Suspense fallback={null}>
      <ConnectDialog
        administrator={isDirectAdministrator(principal)}
        connections={connections}
        onClose={() => setConnecting(false)}
      />
    </Suspense>
  ) : null;
  if (closed || connections.connections?.length !== 0) return dialog;
  return (
    <>
      <section aria-label={t("Connect your AI")} className="as-connect-call">
        <p>{t("No AI is connected yet. Connect one, and ask it for a page.")}</p>
        <button className="as-button as-button--primary" onClick={() => setConnecting(true)} type="button">
          {t("Connect AI")}
        </button>
        <button
          aria-label={t("Do not show this again")}
          className="as-icon-button"
          onClick={() => {
            closeConnectCall(principal);
            setClosed(true);
          }}
          type="button"
        >
          <Icon icon={XIcon} size={16} />
        </button>
      </section>
      {dialog}
    </>
  );
}
