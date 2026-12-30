import {t} from "@/language/language";
import {Text} from "@/language/text";

import {ReviewGate} from "./review-gate.tsx";
import {readApplicationArtifactId, readReviewLocation} from "./review-routes.ts";

const signedOutKey = "artifact-review-signed-out";

/** Remember in this tab that the person ended the session. */
export function rememberSignOut(): void {
  try {
    window.sessionStorage.setItem(signedOutKey, "true");
  } catch {
    // The next screen then has the general text.
  }
}

/** A new session ends the memory of the last sign-out. */
export function forgetSignOut(): void {
  try {
    window.sessionStorage.removeItem(signedOutKey);
  } catch {
    // Nothing was stored.
  }
}

function justSignedOut(): boolean {
  try {
    return window.sessionStorage.getItem(signedOutKey) !== null;
  } catch {
    return false;
  }
}

/**
 * The screen of a person without a session. It never says if the page of a
 * link exists, so each link gets the same text.
 */
export function SignInGate({ended}: {
  /** The person had a session in this tab, and the server does not accept it any more. */
  readonly ended: boolean;
}) {
  const {host, pathname, search} = window.location;
  const action = (
    <a
      className="as-button as-button--primary"
      href={`/auth/login?returnTo=${encodeURIComponent(`${pathname}${search}`)}`}
    >
      {t("Sign in")}
    </a>
  );
  if (ended) {
    return (
      <ReviewGate
        action={action}
        description={t("Sign in again to continue where you were.")}
        title={t("Your session ended")}
      />
    );
  }
  const fromLink = readReviewLocation().artifactId !== null || readApplicationArtifactId() !== null;
  if (fromLink) {
    return (
      <ReviewGate
        action={action}
        description={t("If you do not have an account, ask the person who sent you the link for access.")}
        title={t("This page is only for invited people")}
      >
        <small>
          <Text
            message="If you have an account at {address}, sign in."
            values={{address: <strong>{host}</strong>}}
          />
        </small>
      </ReviewGate>
    );
  }
  if (justSignedOut()) {
    return (
      <ReviewGate
        action={action}
        description={t("Sign in to use Artifact Lib again in this browser.")}
        title={t("You signed out")}
      />
    );
  }
  return (
    <ReviewGate
      action={action}
      description={t("If you do not have an account, ask an administrator to invite you.")}
      title={t("Sign in to continue")}
    >
      <small>
        <Text message="If you have an account at {address}, sign in." values={{address: <strong>{host}</strong>}} />
      </small>
    </ReviewGate>
  );
}
