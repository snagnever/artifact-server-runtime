import {useRef, useState} from "react";

import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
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
  const [block, setBlock] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);
  const updated = changes.some(({previousVersion}) => previousVersion !== undefined);
  const submit = async () => {
    if (pending) return;
    setPending(true);
    try {
      const result = await applyChanges(changes, block);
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
            {plural(changes.length, "Close {count} public link?", "Close {count} public links?")}
          </DialogTitle>
          <DialogDescription>
            {t("Public access will stop. Signed-in members keep access. Downloaded or cached copies can’t be recalled.")}
          </DialogDescription>
        </DialogHeader>
        {updated ? <p className="font-medium">{t("A newer version is public. Check the change before continuing.")}</p> : null}
        <ul aria-label={t("Links to close")} className="as-link-dialog__list" tabIndex={0}>
          {changes.map(({item, previousVersion}) => (
            <li key={linkKey(item)}>
              <ReleaseName item={item} previousVersion={previousVersion} showId />
            </li>
          ))}
        </ul>
        <div className="flex items-start gap-2.5">
          <Checkbox
            aria-describedby="block-links-help"
            checked={block}
            className="mt-0.5"
            // A repeated request must send the same command.
            disabled={pending || error !== null}
            id="block-links"
            onCheckedChange={setBlock}
          />
          <div className="grid gap-1">
            <Label htmlFor="block-links">{t("Keep closed")}</Label>
            <p className="text-sm text-muted-foreground" id="block-links-help">
              {t("Only an admin can allow a public link again.")}
            </p>
          </div>
        </div>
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
            {pending ? t("Closing…") : error === null ? t("Close link") : t("Retry request")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
