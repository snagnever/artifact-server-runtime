import {motion} from "motion/react";
import {type ReactNode, type RefObject, useId} from "react";

import {t} from "@/language/language";

import {ReviewPanelEdge} from "./review-panel-edge.tsx";
import type {ReviewPanelResize} from "./use-review-resizable-panel.ts";

export function ReviewSidePanel({
  children,
  inert = false,
  leaving = false,
  onCollapse,
  panelRef,
  resize,
  side,
}: {
  readonly children: ReactNode;
  readonly inert?: boolean;
  /** The panel is closed and moves out of the window. */
  readonly leaving?: boolean;
  readonly onCollapse: () => void;
  readonly panelRef: RefObject<HTMLElement | null>;
  readonly resize: ReviewPanelResize;
  readonly side: "left" | "right";
}) {
  const id = useId();
  const panel = side === "left" ? "catalog" : "inspector";
  const label = side === "left" ? t("Artifact catalog") : t("Artifact inspector");
  const edge = (
    <ReviewPanelEdge
      controls={id}
      label={side === "left" ? t("Artifact catalog width") : t("Artifact inspector width")}
      onCollapse={onCollapse}
      resize={resize}
      side={side}
    />
  );
  return (
    <div className="as-panel-assembly" data-leaving={leaving} data-side={side} inert={inert || leaving}>
      {side === "right" ? edge : null}
      <motion.aside
        aria-label={label}
        className={`as-${panel}`}
        id={id}
        ref={panelRef}
        style={{width: resize.liveWidth}}
      >
        {children}
      </motion.aside>
      {side === "left" ? edge : null}
    </div>
  );
}
