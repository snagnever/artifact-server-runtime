import {useId, useRef, useState} from "react";

import {formatBytes} from "@/lib/presentation";
import {CommentComposer} from "@/components/comments/comment-composer";
import {CommentMentions} from "@/components/comments/comment-mentions";
import {maximumCommentBodyCharacters} from "@/components/comments/comment-limits";
import {t} from "@/language/language";
import type {ProposedComment} from "@/page-runtime/comments";
import type {ConfirmationAnswer, OpenConfirmation} from "@/page-runtime/confirmations";
import type {OfferedDownload} from "@/page-runtime/downloads";

import {withoutHiddenText} from "../../../../src/core/hidden-text.js";
import {AcceptButton} from "./accept-button.tsx";
import {AgentMessageQuestion} from "./page-agent-message-question.tsx";
import {AgentQuestionQuestion} from "./page-agent-question-question.tsx";
import {anchorOfTarget} from "./page-comments.ts";
import {PublicationQuestion} from "./page-publication-question.tsx";
import {DeviceQuestion} from "./page-device.tsx";
import {openAddress} from "./review-links.ts";
import {selectionExcerpt} from "./review-selection.tsx";
import {useSettled} from "./use-settled.ts";

/** Ask the person, outside the preview, before Review acts for the page. */
export function PageConfirmationRequest(
  {open}: {readonly open: OpenConfirmation | null},
) {
  if (open === null) return null;
  const {answer, id, question} = open;
  return (
    <section aria-label={t("Confirmation")} className="as-page-data">
      <Question answer={answer} key={id} question={question} />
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
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = useSettled(heading);
  const inputId = useId();
  const anchor = target === null ? null : anchorOfTarget(target);
  return (
    <>
      <h2 ref={heading}>{t("Post a comment from this page?")}</h2>
      <p>{t("The page wrote this text. You are the author of the comment, and you can change the text first.")}</p>
      <ul className="as-page-data__list">
        <li>
          <strong>{anchor === null ? t("On the whole version") : t("On this part of the page")}</strong>
          {anchor === null
            ? null
            : <span>{selectionExcerpt(anchor.originalText, anchor.htmlAnchor)}</span>}
        </li>
      </ul>
      {failed ? <p role="alert">{t("The comment could not be posted. Try again.")}</p> : null}
      {/* A page cannot call a person or an agent in the name of the person. */}
      <CommentMentions value={null}>
        <CommentComposer
          autoFocus
          cancelLabel={t("Don’t post")}
          initialBody={withoutHiddenText(body)}
          inputId={inputId}
          label={t("Comment")}
          maximumCharacters={maximumCommentBodyCharacters}
          onCancel={() => answer({code: "declined"})}
          onSubmit={async (text, idempotencyKey) => {
            const stored = await post(text, idempotencyKey);
            if (stored) answer({result: {stored}});
            setFailed(!stored);
            return stored;
          }}
          submitDisabled={!settled}
          submitLabel={t("Post comment")}
        />
      </CommentMentions>
    </>
  );
}

function LinkQuestion({address, answer}: {
  readonly address: URL;
  readonly answer: (answer: ConfirmationAnswer) => void;
}) {
  return (
    <>
      <h2>{t("Open a link from this page?")}</h2>
      <p>{t("This page can read stored data, and an address can carry data to another site. Check the complete address first.")}</p>
      <ul className="as-page-data__list">
        <li>
          <strong>{address.protocol === "mailto:" ? t("Email") : address.host}</strong>
          <span className="as-page-data__address">{address.href}</span>
        </li>
      </ul>
      <div className="as-page-data__actions">
        <AcceptButton
          onClick={() => {
            openAddress(address);
            answer({result: null});
          }}
        >
          {t("Open link")}
        </AcceptButton>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          {t("Don’t open")}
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
      <h2>{t("Save a file from this page?")}</h2>
      <ul className="as-page-data__list">
        <li>
          <strong>{file.name}</strong>
          <span>{file.mediaType}, {formatBytes(file.content.size)}</span>
        </li>
      </ul>
      <div className="as-page-data__actions">
        <AcceptButton onClick={() => answer({result: null})}>{t("Save file")}</AcceptButton>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          {t("Don’t save")}
        </button>
      </div>
    </>
  );
}
