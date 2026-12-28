import {LanguageCircleIcon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {Popover} from "@base-ui/react/popover";
import {useId} from "react";

import {chooseLanguage, type LanguageChoice, t} from "@/language/language";
import {useLanguage} from "@/language/use-language";

/** Each language has its own name, for a person who does not read the current one. */
const languageNames = [
  {label: "English", value: "en"},
  {label: "Español", value: "es"},
  {label: "Português", value: "pt"},
] as const satisfies readonly {readonly label: string; readonly value: LanguageChoice}[];

/** The language of the interface, for this browser. */
function LanguageChoiceField() {
  const {choice} = useLanguage();
  const name = useId();
  const choices = [{label: t("Auto"), value: "auto"}, ...languageNames] as const;
  return (
    <fieldset className="as-theme-choice as-language-choice">
      <legend>{t("Language")}</legend>
      <div>
        {choices.map(({label, value}) => (
          <label key={value} title={value === "auto" ? t("Use the language of this browser") : undefined}>
            <input
              checked={choice === value}
              name={name}
              onChange={() => void chooseLanguage(value)}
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

/** The button in Settings that opens the choice of the language. */
export function LanguageMenu() {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={t("Language")} className="as-icon-button" title={t("Language")}>
        <HugeiconsIcon aria-hidden="true" icon={LanguageCircleIcon} strokeWidth={1.8} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-theme-menu" collisionPadding={8} sideOffset={8}>
          <Popover.Popup aria-label={t("Language")} className="as-theme-menu__popup">
            <LanguageChoiceField />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
