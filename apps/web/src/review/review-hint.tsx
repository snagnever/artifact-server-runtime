import {Tooltip} from "@base-ui/react/tooltip";
import {createContext, type ReactElement, type ReactNode, type RefObject, useContext, useEffect, useRef} from "react";

/** How long the pointer rests on a control before its hint opens. */
const hintDelayMilliseconds = 1_000;
/** After one hint closes, the next control shows its hint at once. */
const hintGroupMilliseconds = 420;

const TabMovesFocus = createContext<RefObject<boolean> | null>(null);

export function ReviewHintProvider({children}: {readonly children: ReactNode}) {
  const tabMovesFocus = useRef(false);
  useEffect(() => {
    const listener = (event: KeyboardEvent | PointerEvent): void => {
      tabMovesFocus.current = "key" in event && event.key === "Tab";
    };
    window.addEventListener("keydown", listener, true);
    window.addEventListener("pointerdown", listener, true);
    return () => {
      window.removeEventListener("keydown", listener, true);
      window.removeEventListener("pointerdown", listener, true);
    };
  }, []);
  return (
    <TabMovesFocus value={tabMovesFocus}>
      <Tooltip.Provider delay={hintDelayMilliseconds} timeout={hintGroupMilliseconds}>
        {children}
      </Tooltip.Provider>
    </TabMovesFocus>
  );
}

/** Show a short text next to one control after the pointer rests on it, or after keyboard focus. */
export function ReviewHint({children, hint, staysOnClick = false}: {
  readonly children: ReactElement;
  readonly hint: string;
  /** Keep the hint open when a click changes its text. */
  readonly staysOnClick?: boolean;
}) {
  const tooltip = useRef<Tooltip.Root.Actions>(null);
  const tabMovesFocus = useContext(TabMovesFocus);
  return (
    // The page is in a frame that takes the pointer events, so a hint that waits
    // for the pointer to come to its text could stay open.
    <Tooltip.Root
      actionsRef={tooltip}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // Review gives the focus back to a control when a panel closes. A hint
        // would then take the next Escape from the person.
        if (open && details.reason === "trigger-focus" && tabMovesFocus?.current !== true) details.cancel();
      }}
    >
      <Tooltip.Trigger
        closeOnClick={!staysOnClick}
        onKeyDown={(event) => {
          // Firefox can defer blur while Tab enters the document frame.
          if (event.key === "Tab") tooltip.current?.close();
        }}
        render={children}
      />
      <Tooltip.Portal>
        <Tooltip.Positioner className="as-hint-positioner" sideOffset={6}>
          <Tooltip.Popup className="as-hint" role="tooltip">{hint}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
