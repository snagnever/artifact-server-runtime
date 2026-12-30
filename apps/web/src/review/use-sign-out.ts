import {useState} from "react";

import {api} from "@/api/client";

import {forgetReview} from "./review-routes.ts";
import {rememberSignOut} from "./sign-in-gate.tsx";

interface SignOut {
  /** The server did not confirm the last attempt. */
  readonly failed: boolean;
  readonly leaving: boolean;
  readonly signOut: () => Promise<void>;
}

/** End the session of this browser, and say when the server did not confirm it. */
export function useSignOut(): SignOut {
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const signOut = async (): Promise<void> => {
    if (leaving) return;
    setLeaving(true);
    setFailed(false);
    try {
      await api.logout();
      forgetReview();
      rememberSignOut();
      window.location.assign("/review");
    } catch {
      setFailed(true);
      setLeaving(false);
    }
  };
  return {failed, leaving, signOut};
}
