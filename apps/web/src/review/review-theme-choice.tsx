import {Moon02Icon, Sun03Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {Popover} from "@base-ui/react/popover";
import {useId} from "react";

import {chooseTheme, type ThemeChoice, useReviewTheme} from "./review-theme.ts";

const choices: readonly {readonly label: string; readonly value: ThemeChoice}[] = [
  {label: "Light", value: "light"},
  {label: "Dark", value: "dark"},
  {label: "Auto", value: "auto"},
];

/** One choice of the theme for Review and for the page that it shows. */
export function ThemeChoiceField() {
  const {choice} = useReviewTheme();
  const name = useId();
  return (
    <fieldset className="as-theme-choice">
      <legend>Theme</legend>
      <div>
        {choices.map(({label, value}) => (
          <label key={value} title={value === "auto" ? "Use the theme of this device" : undefined}>
            <input
              checked={choice === value}
              name={name}
              onChange={() => chooseTheme(value)}
              type="radio"
              value={value}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The button that opens the choice where no other menu has it. */
export function ThemeMenu() {
  const {dark} = useReviewTheme();
  return (
    <Popover.Root>
      <Popover.Trigger aria-label="Theme" className="as-icon-button" title="Theme">
        <HugeiconsIcon aria-hidden="true" icon={dark ? Moon02Icon : Sun03Icon} size={16} strokeWidth={1.8} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-theme-menu" collisionPadding={8} sideOffset={8}>
          <Popover.Popup aria-label="Theme" className="as-theme-menu__popup">
            <ThemeChoiceField />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
