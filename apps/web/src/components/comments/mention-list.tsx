import {Popover} from "@base-ui/react/popover";
import {BotIcon, UserIcon} from "lucide-react";
import {type RefObject, useEffect, useRef} from "react";

import {Icon} from "@/components/icon";
import {plural, t} from "@/language/language";

import type {MentionOption} from "./use-mention-search.ts";

/** The ID of one item, for the text field that keeps the focus. */
export function mentionOptionId(listId: string, key: string): string {
  return `${listId}-${key}`;
}

/** The people and agents that match the name in the comment. The focus stays in the text. */
export function MentionList({anchor, highlighted, id, onClose, onPoint, onSelect, options}: {
  readonly anchor: RefObject<HTMLTextAreaElement | null>;
  readonly highlighted: MentionOption | undefined;
  readonly id: string;
  readonly onClose: () => void;
  readonly onPoint: (index: number) => void;
  readonly onSelect: (option: MentionOption) => void;
  readonly options: readonly MentionOption[];
}) {
  const shown = useRef<HTMLLIElement>(null);
  useEffect(() => {
    shown.current?.scrollIntoView({block: "nearest"});
  }, [highlighted]);
  return (
    <>
      <span className="as-visually-hidden" role="status">
        {options.length === 0 ? null : plural(options.length, "{count} suggestion", "{count} suggestions")}
      </span>
      <Popover.Root
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        open={options.length > 0}
      >
        <Popover.Portal>
          <Popover.Positioner align="start" anchor={anchor} className="as-focus-options" sideOffset={4}>
            <Popover.Popup
              aria-label={t("People and agents")}
              className="as-mention-list"
              finalFocus={false}
              initialFocus={false}
            >
              <ul aria-label={t("People and agents")} id={id} role="listbox">
                {options.map((option, index) => (
                  <li
                    aria-selected={option === highlighted}
                    id={mentionOptionId(id, option.key)}
                    key={option.key}
                    onClick={() => onSelect(option)}
                    // The text field keeps the focus and its caret.
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => onPoint(index)}
                    ref={option === highlighted ? shown : null}
                    role="option"
                  >
                    <Icon icon={option.kind === "agent" ? BotIcon : UserIcon} size={16} />
                    <strong>{option.kind === "agent" ? `@${option.name}` : option.name}</strong>
                    <small>{detailOf(option)}</small>
                  </li>
                ))}
              </ul>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

function detailOf({detail, kind, name}: MentionOption): string {
  if (kind === "member") return detail ?? "";
  if (detail !== null) return t("{name}, connected", {name: detail});
  return name === "agent" ? t("The first agent that connects") : t("Not connected now");
}
