import {formatBytes} from "@/lib/presentation";
import type {ConfirmationAnswer, OpenConfirmation} from "@/page-runtime/confirmations";
import type {OfferedDownload} from "@/page-runtime/downloads";

import {DeviceQuestion} from "./page-device.tsx";

/** Ask the person, outside the preview, before Review acts for the page. */
export function PageConfirmationRequest(
  {open}: {readonly open: OpenConfirmation | null},
) {
  if (open === null) return null;
  const {answer, question} = open;
  return (
    <section aria-label="Confirmation" className="as-page-data">
      {question.kind === "download"
        ? <DownloadQuestion answer={answer} file={question.file} />
        : <DeviceQuestion answer={answer} task={question} />}
    </section>
  );
}

function DownloadQuestion({answer, file}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly file: OfferedDownload;
}) {
  return (
    <>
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
          onClick={() => answer({result: null})}
          type="button"
        >
          Save file
        </button>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          Don’t save
        </button>
      </div>
    </>
  );
}
