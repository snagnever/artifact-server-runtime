import {XIcon} from "lucide-react";
import {useEffect, useState} from "react";

import {Icon} from "@/components/icon";
import {t} from "@/language/language";

import "./review-notice.css";

const shownFor = 8_000;

/**
 * Say the result of an action whose object is gone from the screen. The region
 * stays in the document, because a screen reader reads only a change of it.
 */
export function ReviewNotice({onClose, text}: {
  readonly onClose: () => void;
  readonly text: string | null;
}) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (text === null || held) return undefined;
    const timer = window.setTimeout(onClose, shownFor);
    return () => window.clearTimeout(timer);
  }, [held, onClose, text]);
  return (
    <div className="as-review-notice" data-shown={text !== null}>
      <p role="status">{text}</p>
      {text === null ? null : (
        <button
          aria-label={t("Close message")}
          className="as-icon-button"
          onBlur={() => setHeld(false)}
          onClick={() => {
            setHeld(false);
            onClose();
          }}
          onFocus={() => setHeld(true)}
          type="button"
        >
          <Icon icon={XIcon} size={16} />
        </button>
      )}
    </div>
  );
}
