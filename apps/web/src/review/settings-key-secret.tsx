import {useEffect, useRef, useState} from "react";

import type {IssuedApiKey} from "@/api/client";
import {Button} from "@/components/ui/button";
import {DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {t} from "@/language/language";
import {Text} from "@/language/text";

/** Only the current issue or rotation response contains the full secret. */
export function KeySecret({issued, warning, onClose}: {
  readonly issued: IssuedApiKey;
  readonly warning: boolean;
  readonly onClose: () => void;
}) {
  const [copyState, setCopyState] = useState<"ready" | "copying" | "copied" | "manual">("ready");
  const value = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    title.current?.focus();
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const selectSecret = () => {
    const target = value.current;
    if (target === null) return;
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };

  const copy = async () => {
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
      selectSecret();
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1}>{t("Copy API key now")}</DialogTitle>
        <DialogDescription>
          <Text
            message="Store the key for {name} in a secret manager. You can only see it here."
            values={{name: <bdi>{issued.apiKey.name}</bdi>}}
          />
        </DialogDescription>
      </DialogHeader>
      <code className="as-key-secret" dir="ltr" ref={value} tabIndex={0}>{issued.token}</code>
      <div className="flex flex-wrap gap-2">
        <Button disabled={copyState === "copying"} onClick={() => void copy()} type="button">
          {copyState === "copied" ? t("Copied") : copyState === "copying" ? t("Copying…") : t("Copy API key")}
        </Button>
        <Button onClick={selectSecret} type="button" variant="outline">{t("Select key")}</Button>
      </div>
      <p className="empty:hidden" role="status">
        {copyState === "manual" ? t("Clipboard unavailable. Copy the selected key manually.") : null}
        {copyState === "copied" ? t("Key copied to the clipboard.") : null}
      </p>
      {warning ? (
        <p role="alert">
          {t("Closing hides the secret permanently. If you discard it, the key stays active. Rotate it for a new secret or ask an administrator to revoke it.")}
        </p>
      ) : null}
      <DialogFooter>
        {warning ? <Button onClick={onClose} type="button" variant="destructive">{t("Discard secret")}</Button> : null}
        <Button onClick={onClose} type="button" variant="outline">{t("I stored it")}</Button>
      </DialogFooter>
    </>
  );
}
