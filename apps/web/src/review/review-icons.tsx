import {GlobeIcon, LockIcon, UsersIcon} from "lucide-react";
import type {RefObject} from "react";

import type {AccessSetting} from "@/api/client";
import {Icon, type IconDrawing} from "@/components/icon";
import {t} from "@/language/language";
import {accessSettingLabel} from "@/lib/presentation";

import {ReviewHint} from "./review-hint.tsx";

/** An arrow that leaves an open tile. The arrow moves when the pointer is on its button. */
export function ShareIcon() {
  return (
    <svg
      aria-hidden="true"
      className="as-share-icon"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
    >
      <path d="M10 4.5H8A4.5 4.5 0 0 0 3.5 9v7A4.5 4.5 0 0 0 8 20.5h7a4.5 4.5 0 0 0 4.5-4.5v-1.5" />
      <g className="as-share-icon__arrow">
        <path d="M9 15c0-4.6 2.6-7 7-7" />
        <path
          d="M15.5 4.1v7.8c0 .5.6.8 1 .4l4.4-3.8a.7.7 0 0 0 0-1L16.5 3.7c-.4-.4-1-.1-1 .4Z"
          fill="currentColor"
          strokeWidth="1.2"
        />
      </g>
    </svg>
  );
}

/** Half light and half dark: the theme of the device. */
export function AutoThemeIcon() {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

const accessIcons = {
  account_required: UsersIcon,
  public_link: GlobeIcon,
  restricted: LockIcon,
} as const satisfies Record<AccessSetting, IconDrawing>;

/** A lock, people, or a globe: who can open an artifact. The label is in the text near it. */
export function AccessIcon({access}: {readonly access: AccessSetting}) {
  return (
    <span className="as-access-icon" data-access={access}>
      <Icon icon={accessIcons[access]} size={15} />
    </span>
  );
}

/** The same drawing where no text near it says who can open the artifact. */
export function AccessMark({access, owned}: {readonly access: AccessSetting; readonly owned: boolean}) {
  const label = accessSettingLabel(access, owned);
  return (
    <span aria-label={label} className="as-access-mark" role="img" title={label}>
      <AccessIcon access={access} />
    </span>
  );
}

/** The same drawing as a button that opens the choice of who can open the artifact. */
export function AccessButton({access, anchor, canChange, disabled, onOpen, owned}: {
  readonly access: AccessSetting;
  /** Share opens beside this button. */
  readonly anchor: RefObject<HTMLButtonElement | null>;
  readonly canChange: boolean;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly owned: boolean;
}) {
  const setting = {access: accessSettingLabel(access, owned)};
  const label = t("Who can open it: {access}", setting);
  return (
    <ReviewHint hint={canChange ? t("Who can open it: {access}. Select to change it.", setting) : label}>
      <button
        aria-haspopup="dialog"
        aria-label={label}
        className="as-access-button"
        disabled={disabled}
        onClick={onOpen}
        ref={anchor}
        type="button"
      >
        <AccessIcon access={access} />
      </button>
    </ReviewHint>
  );
}
