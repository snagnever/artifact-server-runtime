import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";

export const phoneScreen = window.matchMedia("(max-width: 720px)");
const tabletScreen = window.matchMedia("(max-width: 1180px)");

function subscribe(update: () => void) {
  phoneScreen.addEventListener("change", update);
  tabletScreen.addEventListener("change", update);
  return () => {
    phoneScreen.removeEventListener("change", update);
    tabletScreen.removeEventListener("change", update);
  };
}

function layout() {
  return phoneScreen.matches ? "phone" : tabletScreen.matches ? "tablet" : "desktop";
}

type Panel = "catalog" | "inspector";

const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
/** The time that a closed drawer has to leave, as in review-motion.css. */
const leaveMilliseconds = 160;

/** Docked panels retain the desktop preference. A narrow viewport starts
 * with the document, and only an explicit action opens a covering panel. */
export function useReviewPanels({startInCatalog, focusMode, targeting}: {
  readonly startInCatalog: boolean;
  readonly focusMode: boolean;
  readonly targeting: boolean;
}) {
  const [viewport, setViewport] = useState(layout);
  const [catalogDocked, setCatalogDocked] = useState(true);
  const [inspectorDocked, setInspectorDocked] = useState(true);
  const [drawer, setDrawer] = useState<Panel | null>(() =>
    phoneScreen.matches && startInCatalog ? "catalog" : null);
  /** The drawer that is closed and that the person still sees for a moment. */
  const [leaving, setLeaving] = useState<Panel | null>(null);
  /** A drawer that is open from the start does not move. */
  const [drawersMove, setDrawersMove] = useState(false);
  const active = useRef<Panel | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const catalog = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const preview = useRef<HTMLElement>(null);
  const overlay = focusMode || viewport === "desktop" ? null : drawer;
  const catalogOpen = viewport === "phone" ? overlay === "catalog" : catalogDocked;
  const inspectorOpen = viewport === "desktop" ? inspectorDocked || drawer === "inspector" : overlay === "inspector";

  useLayoutEffect(() => {
    const update = () => {
      const next = layout();
      if (next === viewport) return;
      // Decide before React removes the old panel. Only carry a selection
      // or a focused editor across layouts. Other drawers yield to the file.
      const focused = document.activeElement;
      const editing = inspector.current !== null
        && (targeting || (focused instanceof HTMLTextAreaElement && inspector.current.contains(focused)));
      setDrawer(editing ? "inspector" : null);
      setViewport(next);
    };
    const unsubscribe = subscribe(update);
    update();
    return unsubscribe;
  }, [targeting, viewport]);

  useEffect(() => {
    if (leaving === null) return undefined;
    const timer = setTimeout(() => setLeaving(null), leaveMilliseconds);
    return () => clearTimeout(timer);
  }, [leaving]);

  const setPanel = useCallback((side: Panel, show: boolean) => {
    const floating = side === "catalog" ? phoneScreen.matches : tabletScreen.matches;
    if (floating) {
      setDrawersMove(true);
      if (show && active.current !== side) {
        origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      setDrawer((current) => show ? side : current === side ? null : current);
      if (show) setLeaving((current) => current === side ? null : current);
      else if (active.current === side && !lessMotion.matches) setLeaving(side);
    } else if (side === "catalog") setCatalogDocked(show);
    else {
      setInspectorDocked(show);
      if (!show) setDrawer(null);
    }
  }, []);

  const setCatalogOpen = useCallback((open: boolean) => setPanel("catalog", open), [setPanel]);
  const setInspectorOpen = useCallback((open: boolean) => setPanel("inspector", open), [setPanel]);

  useLayoutEffect(() => {
    const previous = active.current;
    active.current = overlay;
    if (overlay !== null) {
      const pane = overlay === "catalog" ? catalog.current : inspector.current;
      if (pane?.contains(document.activeElement)) return;
      const first = pane?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], .as-catalog__header-actions button');
      first?.focus({preventScroll: true});
    } else if (previous !== null && !focusMode) {
      const target = origin.current;
      origin.current = null;
      // A drawer that became a dock still owns its focus.
      const pane = previous === "catalog" ? catalog.current : inspector.current;
      if (pane?.contains(document.activeElement) && pane.closest("[inert]") === null) return;
      const fallback = preview.current?.querySelector<HTMLElement>(`[data-open-panel="${previous}"]`);
      const trigger = target?.isConnected && target !== document.body ? target : fallback;
      (trigger ?? preview.current)?.focus({preventScroll: true});
    }
  }, [focusMode, overlay]);

  return {
    catalog, catalogOpen, drawersMove, inspector, inspectorOpen, leaving: focusMode ? null : leaving, overlay, preview,
    phone: viewport === "phone", setCatalogOpen, setInspectorOpen,
  };
}
