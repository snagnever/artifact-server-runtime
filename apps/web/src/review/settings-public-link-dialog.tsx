import {useRef, useState} from "react";

import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {plural, t} from "@/language/language";
import {errorMessage} from "@/lib/presentation";
import {applyChanges, linkKey, type LinkChange} from "./settings-public-link-changes.ts";
import {ReleaseName} from "./settings-public-link-inventory.tsx";

export function PublicLinkDialog({changes, origin, onClose, onResult}: {
  readonly changes: readonly LinkChange[];
  readonly origin: HTMLElement;
  readonly onClose: () => void;
  readonly onResult: (result: Awaited<ReturnType<typeof applyChanges>>) => void;
}) {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);
  const updated = changes.some(({previousVersion}) => previousVersion !== undefined);
  const submit = async () => {
    if (pending) return;
    setPending(true);
    try {
      const result = await applyChanges(changes);
      finished.current = true;
      onResult(result);
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? errorMessage(caught) : t("Check your connection."));
      setPending(false);
    }
  };
  return (
    <Dialog
      onOpenChange={(next) => { if (!pending) setOpen(next); }}
      onOpenChangeComplete={(visible) => { if (!visible) onClose(); }}
      open={open}
    >
      <DialogContent
        className="as-management-dialog as-link-dialog"
        finalFocus={() => finished.current ? document.getElementById("public-link-result") : origin}
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle>
            {plural(changes.length, "Make {count} public link private?", "Make {count} public links private?")}
          </DialogTitle>
          <DialogDescription>
            {t("Public access will stop. Signed-in members keep access. Downloaded or cached copies can’t be recalled.")}
          </DialogDescription>
        </DialogHeader>
        {updated ? <p className="font-medium">{t("A newer version is public. Check the change before continuing.")}</p> : null}
        <ul aria-label={t("Links to make private")} className="as-link-dialog__list" tabIndex={0}>
          {changes.map(({item, previousVersion}) => (
            <li key={linkKey(item)}>
              <ReleaseName item={item} previousVersion={previousVersion} showId />
            </li>
          ))}
        </ul>
        {error === null ? (
          <p className="text-sm text-muted-foreground">{t("We’ll skip any release that changes before you confirm.")}</p>
        ) : (
          <p className="text-sm text-destructive" role="alert">
            {t("Couldn’t confirm the result.")} {error} {t("Retry the same request or reload the list to check access.")}
          </p>
        )}
        <DialogFooter>
          <Button disabled={pending} onClick={() => setOpen(false)} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button disabled={pending} onClick={() => void submit()} type="button">
            {pending ? t("Making private…") : error === null ? t("Make private") : t("Retry request")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
