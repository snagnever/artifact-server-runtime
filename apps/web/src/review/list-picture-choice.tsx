import {ImageIcon, ComponentIcon} from "lucide-react";
import {useState} from "react";

import {Icon} from "@/components/icon";
import {t} from "@/language/language";

const storageKey = "artifact-review-list-picture";

export type ListPicture = "icon" | "thumbnail";

function readStoredPicture(): ListPicture {
  try {
    return window.localStorage.getItem(storageKey) === "thumbnail" ? "thumbnail" : "icon";
  } catch {
    return "icon";
  }
}

/** The picture of each row in the lists of this browser. */
export function useListPicture(): readonly [ListPicture, (picture: ListPicture) => void] {
  const [picture, setPicture] = useState(readStoredPicture);
  const choose = (next: ListPicture): void => {
    setPicture(next);
    try {
      if (next === "icon") window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, next);
    } catch {
      // The choice applies until the reload if the browser blocks the storage.
    }
  };
  return [picture, choose];
}

export function ListPictureChoice({onChoose, picture}: {
  readonly onChoose: (picture: ListPicture) => void;
  readonly picture: ListPicture;
}) {
  return (
    <div aria-label={t("Picture in the list")} className="as-list-picture" role="group">
      {([
        ["icon", ComponentIcon, t("Icons")],
        ["thumbnail", ImageIcon, t("Thumbnails")],
      ] as const).map(([value, drawing, label]) => (
        <button
          aria-label={label}
          aria-pressed={picture === value}
          key={value}
          onClick={() => onChoose(value)}
          title={label}
          type="button"
        >
          <Icon icon={drawing} size={16} />
        </button>
      ))}
    </div>
  );
}
