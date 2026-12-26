import {useId, useState} from "react";

import {formatBytes} from "@/lib/presentation";
import {CommentComposer} from "@/components/comments/comment-composer";
import {maximumCommentBodyCharacters} from "@/components/comments/comment-limits";
import type {ProposedComment} from "@/page-runtime/comments";
import type {ConfirmationAnswer, OpenConfirmation} from "@/page-runtime/confirmations";
import type {OfferedDownload} from "@/page-runtime/downloads";

import {AgentMessageQuestion} from "./page-agent-message-question.tsx";
import {AgentQuestionQuestion} from "./page-agent-question-question.tsx";
import {anchorOfTarget} from "./page-comments.ts";
import {PublicationQuestion} from "./page-publication-question.tsx";
import {DeviceQuestion} from "./page-device.tsx";
import {openAddress} from "./review-links.ts";
import {selectionExcerpt} from "./review-selection.tsx";

/** Ask the person, outside the preview, before Review acts for the page. */
export function PageConfirmationRequest(
  {open}: {readonly open: OpenConfirmation | null},
) {
  if (open === null) return null;
  const {answer, question} = open;
  return (
    <section aria-label="Confirmation" className="as-page-data">
      <Question answer={answer} question={question} />
    </section>
  );
}

function Question({answer, question}: Pick<OpenConfirmation, "answer" | "question">) {
  if (question.kind === "agentMessage") {
    return <AgentMessageQuestion answer={answer} message={question.message} />;
  }
  if (question.kind === "agentQuestion") {
    return <AgentQuestionQuestion answer={answer} question={question.question} />;
  }
  if (question.kind === "comment") {
    return <CommentQuestion answer={answer} comment={question.comment} />;
  }
  if (question.kind === "download") {
    return <DownloadQuestion answer={answer} file={question.file} />;
  }
  if (question.kind === "link") {
    return <LinkQuestion address={question.address} answer={answer} />;
  }
  if (question.kind === "publication") {
    return <PublicationQuestion answer={answer} publication={question.publication} />;
  }
  return <DeviceQuestion answer={answer} task={question} />;
}

function CommentQuestion({answer, comment}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly comment: ProposedComment;
}) {
  const {body, post, target} = comment;
  const [failed, setFailed] = useState(false);
  const inputId = useId();
  const anchor = target === null ? null : anchorOfTarget(target);
  return (
    <>
      <h2>Post a comment from this page?</h2>
      <p>The page wrote this text. You are the author of the comment, and you can change the text first.</p>
      <ul className="as-page-data__list">
        <li>
          <strong>{anchor === null ? "On the whole version" : "On this part of the page"}</strong>
          {anchor === null
            ? null
            : <span>{selectionExcerpt(anchor.originalText, anchor.htmlAnchor)}</span>}
        </li>
      </ul>
      {failed ? <p role="alert">The comment could not be posted. Try again.</p> : null}
      <CommentComposer
        autoFocus
        cancelLabel="Don’t post"
        initialBody={body}
        inputId={inputId}
        label="Comment"
        maximumCharacters={maximumCommentBodyCharacters}
        onCancel={() => answer({code: "declined"})}
        onSubmit={async (text, idempotencyKey) => {
          const stored = await post(text, idempotencyKey);
          if (stored) answer({result: {stored}});
          setFailed(!stored);
          return stored;
        }}
        submitLabel="Post comment"
      />
    </>
  );
}

function LinkQuestion({address, answer}: {
  readonly address: URL;
  readonly answer: (answer: ConfirmationAnswer) => void;
}) {
  return (
    <>
      <h2>Open a link from this page?</h2>
      <p>This page can read stored data, and an address can carry data to another site. Check the complete address first.</p>
      <ul className="as-page-data__list">
        <li>
          <strong>{address.protocol === "mailto:" ? "Email" : address.host}</strong>
          <span className="as-page-data__address">{address.href}</span>
        </li>
      </ul>
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          onClick={() => {
            openAddress(address);
            answer({result: null});
          }}
          type="button"
        >
          Open link
        </button>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          Don’t open
        </button>
      </div>
    </>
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
