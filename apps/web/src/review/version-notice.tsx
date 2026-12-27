/** Say that the artifact has another current version, and let the person open it. */
export function VersionNotice({currentNumber, onDismiss, onOpen, shownNumber}: {
  /** Null until Review reads the number of the current version. */
  readonly currentNumber: number | null;
  readonly onDismiss: () => void;
  readonly onOpen: () => void;
  readonly shownNumber: number;
}) {
  return (
    <section aria-label="Another version is current" className="as-page-data as-version-notice" role="status">
      <p>
        {currentNumber === null
          ? "Another version is current."
          : currentNumber > shownNumber
            ? `There is a new version: version ${currentNumber}.`
            : `Version ${currentNumber} is the current version.`}{" "}
        You see version {shownNumber} and its comments.
      </p>
      <div className="as-version-notice__actions">
        <button className="as-button as-button--primary" onClick={onOpen} type="button">
          Open {currentNumber === null ? "current version" : `version ${currentNumber}`}
        </button>
        <button className="as-button" onClick={onDismiss} type="button">Stay here</button>
      </div>
    </section>
  );
}
