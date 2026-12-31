import {useState} from "react";

import type {Project, Session} from "@/api/client";
import {t} from "@/language/language";
import {errorText} from "@/lib/presentation";

import {AppMark} from "./app-mark.tsx";
import {isDirectAdministrator} from "./artifact-ownership.ts";
import {useAiConnections} from "./connection-status.tsx";
import {exampleItems, exampleName} from "./example-page.ts";
import exampleScene from "./example-scene.svg";
import {rememberStart} from "./first-visit.ts";
import {findOrCreateExample} from "./open-example.ts";
import {LanguageMenu} from "./review-language-choice.tsx";
import {connectableApps} from "./settings-connect.tsx";
import {CompareDialog, ConnectDialog, FirstRequests} from "./start-dialogs.tsx";
import "./start.css";

/** The first steps: connect an AI, or see what an artifact here can do. */
export function StartScreen({projects, session}: {
  readonly projects: readonly Project[];
  readonly session: Session;
}) {
  const {principal} = session;
  const [chosenApp, setChosenApp] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [example, setExample] = useState<{readonly error: Error | null; readonly opening: boolean}>(
    {error: null, opening: false},
  );
  const connections = useAiConnections();
  const connected = (connections.connections?.length ?? 0) > 0;
  const openExample = async (): Promise<void> => {
    setExample({error: null, opening: true});
    try {
      window.location.assign(await findOrCreateExample(principal, projects));
    } catch (caught) {
      setExample({
        error: caught instanceof Error ? caught : new Error(t("The example could not open. Try again.")),
        opening: false,
      });
    }
  };
  return (
    <main className="as-start" id="main-content">
      <section aria-labelledby="as-start-connect" className="as-start__connect">
        <div className="as-start__top">
          <AppMark className="as-catalog__brand-mark as-start__mark" />
          <LanguageMenu />
        </div>
        <h1 id="as-start-connect">
          {connected ? t("Ask for your first page") : t("Connect your AI and ask for your first page")}
        </h1>
        <p>{t("You describe what you need. The AI creates the page, publishes it here, and gives you a link.")}</p>
        {connected ? <FirstRequests /> : null}
        <div aria-label={t("Choose your app")} className="as-start__apps" role="group">
          {connected ? (
            <button className="as-button" onClick={() => setChosenApp("claude-desktop")} type="button">
              {t("Connect another app")}
            </button>
          ) : connectableApps().map(({id, name}) => (
            <button className="as-button" key={id} onClick={() => setChosenApp(id)} type="button">{name}</button>
          ))}
        </div>
        <a className="as-start__library" href="/review" onClick={() => rememberStart(principal)}>
          {t("Go to the library")}
        </a>
      </section>
      <section aria-labelledby="as-start-example" className="as-start__example">
        <h2 id="as-start-example">{t("Or see what the artifacts here can do")}</h2>
        <ul>
          <li>{t("Two AIs change the same page.")}</li>
          <li>{t("A comment to an AI becomes a change.")}</li>
          <li>{t("The group uses the page at the same time.")}</li>
        </ul>
        <div className="as-start__actions">
          <button
            aria-busy={example.opening}
            className="as-button"
            disabled={example.opening}
            onClick={() => void openExample()}
            type="button"
          >
            {example.opening ? t("Opening the example…") : t("See an artifact at work")}
          </button>
          <button className="as-start__compare" onClick={() => setComparing(true)} type="button">
            {t("Compare with Claude Artifacts")}
          </button>
        </div>
        {example.error === null ? null : <p role="alert">{errorText(example.error)}</p>}
        <div aria-hidden="true" className="as-start__picture">
          <img alt="" src={exampleScene} />
          <strong>{exampleName()}</strong>
          <ul>
            {exampleItems().map((item, index) => <li data-done={index === 0} key={item}>{item}</li>)}
          </ul>
        </div>
      </section>
      {chosenApp === null ? null : (
        <ConnectDialog
          administrator={isDirectAdministrator(principal)}
          connections={connections}
          firstApp={chosenApp}
          onClose={() => setChosenApp(null)}
        />
      )}
      {comparing ? (
        <CompareDialog
          onClose={() => setComparing(false)}
          onConnect={() => {
            setComparing(false);
            setChosenApp("claude-desktop");
          }}
        />
      ) : null}
    </main>
  );
}
