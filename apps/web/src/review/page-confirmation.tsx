import {formatBytes} from "@/lib/presentation";
import type {OpenConfirmation} from "@/page-runtime/confirmations";

/** Ask the person, outside the preview, before Review acts for the page. */
export function PageConfirmationRequest(
  {open}: {readonly open: OpenConfirmation | null},
) {
  if (open === null) return null;
  const {answer, confirmation: {file}} = open;
  return (
    <section aria-label="Confirmation" className="as-page-data">
      <h2>Save a file from this page?</h2>
      <ul className="as-page-data__list">
        <li>
          <strong>{file.name}</strong>
          <span>{file.mediaType}, {formatBytes(file.content.size)}</span>
        </li>
      </ul>
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          onClick={() => answer(true)}
          type="button"
        >
          Save file
        </button>
        <button className="as-button" onClick={() => answer(false)} type="button">
          Don’t save
        </button>
      </div>
    </section>
  );
}
