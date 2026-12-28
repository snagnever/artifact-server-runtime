import {type ReactNode, useRef} from "react";

import {useSettled} from "./use-settled.ts";

/**
 * The button that accepts what a page asks for. The page chooses when its
 * question appears, so the button works only after it stays in its place.
 */
export function AcceptButton({children, disabled = false, onClick}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const settled = useSettled(button);
  return (
    <button
      className="as-button as-button--primary"
      disabled={disabled || !settled}
      onClick={onClick}
      ref={button}
      type="button"
    >
      {children}
    </button>
  );
}
