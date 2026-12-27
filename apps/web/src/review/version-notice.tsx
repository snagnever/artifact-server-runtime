import {t} from "@/language/language";

/** Say that the artifact has another current version, and let the person open it. */
export function VersionNotice({currentNumber, onDismiss, onOpen, shownNumber}: {
  /** Null until Review reads the number of the current version. */
  readonly currentNumber: number | null;
  readonly onDismiss: () => void;
  readonly onOpen: () => void;
  readonly shownNumber: number;
}) {
  return (
    <section aria-label={t("Another version is current")} className="as-page-data as-version-notice" role="status">
      <p>
        {currentNumber === null
          ? t("Another version is current.")
          : currentNumber > shownNumber
            ? t("There is a new version: version {number}.", {number: currentNumber})
            : t("Version {number} is the current version.", {number: currentNumber})}{" "}
        {t("You see version {number} and its comments.", {number: shownNumber})}
      </p>
      <div className="as-version-notice__actions">
        <button className="as-button as-button--primary" onClick={onOpen} type="button">
          {currentNumber === null ? t("Open current version") : t("Open version {number}", {number: currentNumber})}
        </button>
        <button className="as-button" onClick={onDismiss} type="button">{t("Stay here")}</button>
      </div>
    </section>
  );
}
