import {Popover} from "@base-ui/react/popover";
import {EllipsisIcon} from "lucide-react";
import {Icon, type IconDrawing} from "@/components/icon";
import {createContext, type MouseEvent, type ReactNode, type Ref, useContext} from "react";

import {t} from "@/language/language";

import {ReviewHint} from "./review-hint.tsx";

const CloseMenu = createContext<() => void>(() => undefined);

/** The ⋯ menu of the full-screen bar and of the header of Review. */
export function ReviewMoreMenu({children, mark, onOpenChange, open, side, triggerClassName, triggerRef}: {
  readonly children: ReactNode;
  /** A decoration on the edge of the open menu. */
  readonly mark?: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly side: "bottom" | "top";
  readonly triggerClassName: string;
  readonly triggerRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <Popover.Root onOpenChange={onOpenChange} open={open}>
      <ReviewHint hint={t("More options")}>
        <Popover.Trigger aria-label={t("More")} className={triggerClassName} ref={triggerRef}>
          <Icon icon={EllipsisIcon} />
        </Popover.Trigger>
      </ReviewHint>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-focus-options" side={side} sideOffset={10}>
          <Popover.Popup aria-label={t("Viewer options")} className="as-focus-options__menu">
            <CloseMenu value={() => onOpenChange(false)}>{children}</CloseMenu>
          </Popover.Popup>
          {open ? mark : null}
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** One item of the menu. A click closes the menu before it does its work. */
export function ReviewMoreItem({children, disabled = false, icon, keyShortcuts, onSelect}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly icon: IconDrawing;
  readonly keyShortcuts?: string | undefined;
  readonly onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const close = useContext(CloseMenu);
  return (
    <button
      aria-keyshortcuts={keyShortcuts}
      disabled={disabled}
      onClick={(event) => {
        close();
        onSelect(event);
      }}
      type="button"
    >
      <Icon icon={icon} />
      {children}
    </button>
  );
}
