import {Moon02Icon, Sun03Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {Popover} from "@base-ui/react/popover";
import {useId} from "react";

import {type PlainMessage, t} from "@/language/language";

import {ReviewHint} from "./review-hint.tsx";
import {AutoThemeIcon} from "./review-icons.tsx";
import {chooseTheme, type ThemeChoice, useReviewTheme} from "./review-theme.ts";

const choices: readonly {readonly label: PlainMessage; readonly value: ThemeChoice}[] = [
  {label: "Light", value: "light"},
  {label: "Dark", value: "dark"},
  {label: "Auto", value: "auto"},
];

/** The label of each choice, and the choice that the next click selects. */
const steps = {
  auto: {label: "Auto", next: "light"},
  dark: {label: "Dark", next: "auto"},
  light: {label: "Light", next: "dark"},
} as const satisfies Record<ThemeChoice, {readonly label: PlainMessage; readonly next: ThemeChoice}>;

function ThemeIcon({choice}: {readonly choice: ThemeChoice}) {
  return choice === "auto"
    ? <AutoThemeIcon />
    : <HugeiconsIcon aria-hidden="true" icon={choice === "dark" ? Moon02Icon : Sun03Icon} strokeWidth={1.8} />;
}

/** One button that goes from light to dark to automatic. */
export function ThemeToggle({className}: {readonly className: string}) {
  const {choice} = useReviewTheme();
  const {label, next} = steps[choice];
  return (
    <ReviewHint hint={choice === "auto" ? t("Theme: Auto (same as this device)") : t("Theme: {name}", {name: t(label)})} staysOnClick>
      <button
        aria-label={t("Theme: {name}", {name: t(label)})}
        className={className}
        onClick={() => chooseTheme(next)}
        type="button"
      >
        <ThemeIcon choice={choice} />
      </button>
    </ReviewHint>
  );
}

/** One choice of the theme for Review and for the page that it shows. */
export function ThemeChoiceField({showsIcon = false}: {
  /** In a menu where each item has an icon. */
  readonly showsIcon?: boolean;
}) {
  const {choice} = useReviewTheme();
  const name = useId();
  return (
    <fieldset className="as-theme-choice">
      <legend>
        {showsIcon ? <ThemeIcon choice={choice} /> : null}
        {t("Theme")}
      </legend>
      <div>
        {choices.map(({label, value}) => (
          <label key={value} title={value === "auto" ? t("Use the theme of this device") : undefined}>
            <input
              checked={choice === value}
              name={name}
              onChange={() => chooseTheme(value)}
              type="radio"
              value={value}
            />
            {t(label)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The button that opens the choice where no other menu has it. */
export function ThemeMenu() {
  const {choice} = useReviewTheme();
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={t("Theme")} className="as-icon-button" title={t("Theme")}>
        <ThemeIcon choice={choice} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-theme-menu" collisionPadding={8} sideOffset={8}>
          <Popover.Popup aria-label={t("Theme")} className="as-theme-menu__popup">
            <ThemeChoiceField />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
