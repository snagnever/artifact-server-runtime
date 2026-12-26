import {useCallback, useEffect, useState, useSyncExternalStore} from "react";

/** The event that a browser sends when it can install the page. */
interface InstallOffer extends Event {
  readonly prompt: () => Promise<void>;
}

declare global {
  interface WindowEventMap {
    /** Chromium has this event, and the DOM library does not. */
    beforeinstallprompt: InstallOffer;
  }
}

const installedDisplay = window.matchMedia("(display-mode: standalone)");

/** Whether this window is an installed application. */
export function isInstalledWindow(): boolean {
  return installedDisplay.matches;
}

function subscribeToDisplay(update: () => void): () => void {
  installedDisplay.addEventListener("change", update);
  return () => installedDisplay.removeEventListener("change", update);
}

/** What a person can do with the window of one artifact. */
export interface ApplicationWindow {
  /** Ask the browser to install the artifact, or null without an offer. */
  readonly install: (() => void) | null;
}

/**
 * Give the browser the manifest of one artifact, and keep its offer to install
 * the artifact. Null means that this page is not the window of an artifact.
 */
export function useApplicationWindow(
  artifact: {readonly id: string; readonly projectId: string} | null,
): ApplicationWindow {
  const [offer, setOffer] = useState<InstallOffer | null>(null);
  const installed = useSyncExternalStore(subscribeToDisplay, isInstalledWindow);
  const id = artifact?.id ?? null;
  const projectId = artifact?.projectId ?? null;

  useEffect(() => {
    if (id === null || projectId === null) return undefined;
    const receive = (event: InstallOffer): void => {
      event.preventDefault();
      setOffer(event);
    };
    const forget = (): void => setOffer(null);
    window.addEventListener("beforeinstallprompt", receive);
    window.addEventListener("appinstalled", forget);
    const link = document.createElement("link");
    link.rel = "manifest";
    // The manifest needs the session. A browser sends no cookie without this.
    link.crossOrigin = "use-credentials";
    link.href = `/api/v1/artifacts/${encodeURIComponent(id)}/application/manifest?${
      new URLSearchParams({projectId})}`;
    document.head.append(link);
    return () => {
      link.remove();
      window.removeEventListener("beforeinstallprompt", receive);
      window.removeEventListener("appinstalled", forget);
      setOffer(null);
    };
  }, [id, projectId]);

  const install = useCallback((): void => {
    // A browser accepts one answer for each offer.
    setOffer(null);
    void offer?.prompt();
  }, [offer]);
  return {install: offer === null || installed ? null : install};
}
