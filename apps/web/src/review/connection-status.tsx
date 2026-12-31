import {useCallback, useEffect, useRef, useState} from "react";

import {type AiConnection, api} from "@/api/client";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {t} from "@/language/language";
import {formatRelativeTime} from "@/lib/presentation";

import {connectedAppName} from "./connected-app-name.ts";

/** A person waits for the change while the app connects. */
const pollIntervalMilliseconds = 4_000;

/** What the screen knows about the AI apps of the person. */
export interface ConnectionState {
  /** Null until the first answer of the server. */
  readonly connections: readonly AiConnection[] | null;
  /** The app that connected while the screen was open. */
  readonly arrived: AiConnection | null;
  /** The time of the last answer. */
  readonly readAt: number;
}

const nothingRead: ConnectionState = {arrived: null, connections: null, readAt: 0};

function newest(
  before: readonly AiConnection[],
  now: readonly AiConnection[],
): AiConnection | null {
  return now.find(({app, lastConnectedAt}) =>
    before.every((old) => old.app !== app || old.lastConnectedAt < lastConnectedAt)) ?? null;
}

/** Read the AI apps of the person. While `waiting`, see an app that connects. */
export function useAiConnections(waiting = true): ConnectionState {
  const [state, setState] = useState(nothingRead);
  const reading = useRef(false);

  const read = useCallback(async (): Promise<void> => {
    if (reading.current) return;
    reading.current = true;
    try {
      const {connections} = await api.aiConnections();
      setState((current) => ({
        arrived: (current.connections === null
          ? null
          : newest(current.connections, connections)) ?? current.arrived,
        connections,
        readAt: Date.now(),
      }));
    } catch {
      // The steps work without this state. The next read can succeed.
    } finally {
      reading.current = false;
    }
  }, []);
  useEffect(() => { void read(); }, [read]);
  useCommentPoll(read, waiting, pollIntervalMilliseconds);
  return state;
}

/** Say which AI apps of the person use this server. */
export function ConnectionStatus({state}: {readonly state: ConnectionState}) {
  const {arrived, connections, readAt} = state;
  return (
    <section aria-label={t("Connected apps")} className={connections === null ? undefined : "as-connected"}>
      <p role="status">
        {connections === null
          ? null
          : arrived !== null
            ? t("{name} is connected.", {name: connectedAppName(arrived.app)})
            : connections.length === 0
              ? t("No AI is connected to your account yet. This page shows it when an app connects.")
              : null}
      </p>
      {connections === null || connections.length === 0 ? null : (
        <ul>
          {connections.map(({app, lastConnectedAt}) => (
            <li key={app}>
              <strong title={app}>{connectedAppName(app)}</strong>
              <span>
                {t("Last connection: {time}", {time: formatRelativeTime(lastConnectedAt, readAt)})}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
