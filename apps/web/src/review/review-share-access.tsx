import {CheckIcon, CopyIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {useEffect, useId, useState, type Ref} from "react";

import {api, ApiError, type AccessSetting, type ArtifactDetails, type Principal} from "@/api/client";
import {t} from "@/language/language";
import {serverText} from "@/language/server-text";
import {errorText} from "@/lib/presentation";
import {belongsToLocalAgent, mayChangeRestriction, restrictsToSelf} from "./artifact-ownership.ts";
import {CopyField} from "./copy-field.tsx";
import {opensOnlyHere} from "./link-reach.ts";
import {AccessIcon} from "./review-icons.tsx";

interface AccessChoice {
  readonly versionId: string;
  readonly previous: AccessSetting;
  readonly selected: AccessSetting;
}

/**
 * Who can open the artifact, and the button that copies its link. A new choice
 * takes effect only with that button, because the arrow keys change a closed
 * select in some browsers.
 */
export function ShareAccess({
  busy, canChange, details, link, onRefresh, onSaved, principal, select, setBusy,
}: {
  readonly busy: boolean;
  readonly canChange: boolean;
  readonly details: ArtifactDetails;
  readonly link: string;
  readonly onRefresh: () => Promise<void>;
  readonly onSaved: (artifact: ArtifactDetails["artifact"]) => void;
  readonly principal: Principal;
  readonly select: Ref<HTMLSelectElement>;
  readonly setBusy: (busy: boolean) => void;
}) {
  const {artifact, current} = details;
  const owner = restrictsToSelf(principal, artifact);
  const explanation = useId();
  const [choice, setChoice] = useState<AccessChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [copy, setCopy] = useState<"blocked" | "copied" | "ready">("ready");
  const changed = choice !== null && (
    choice.versionId !== current.version.id || choice.previous !== artifact.accessSetting
  );
  const selection = choice === null || changed ? artifact.accessSetting : choice.selected;
  const unsaved = selection !== artifact.accessSetting;
  const local = opensOnlyHere(link);
  const effect = unsaved ? consequence(artifact.accessSetting, selection, local) : "";
  // A key of a person keeps its access. The local agent has no person.
  const visitorData = useVisitorData(artifact, selection === "public_link");
  const agentLosesIt = selection === "restricted" && (belongsToLocalAgent(artifact) || local);

  useEffect(() => {
    if (copy !== "copied") return undefined;
    const timer = setTimeout(() => setCopy("ready"), 1_800);
    return () => clearTimeout(timer);
  }, [copy]);

  const refresh = async (): Promise<void> => {
    setBusy(true);
    try {
      await onRefresh();
      setNeedsRefresh(false);
    } catch {
      setNeedsRefresh(true);
    } finally {
      setBusy(false);
    }
  };

  const save = async (): Promise<boolean> => {
    if (choice === null) return false;
    setBusy(true);
    try {
      const result = await api.changeAccess(
        artifact.projectId, artifact.id, choice.versionId, choice.previous, selection, crypto.randomUUID(),
      );
      const warning = artifact.accessSetting === "public_link" ? result.warning : null;
      setSaved(warning === null ? t("Saved.") : `${t("Saved.")} ${serverText(warning)}`);
      setChoice(null);
      onSaved(result.artifact);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught) : t("Access could not be changed."));
      if (caught instanceof ApiError && caught.status === 409) {
        setChoice(null);
        await refresh();
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const share = async (): Promise<void> => {
    if (busy) return;
    setError(null);
    setSaved(null);
    if (unsaved && !await save()) return;
    // No other person can open the link of a restricted artifact.
    if (unsaved && selection === "restricted") return;
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
      setSaved((text) => text === null ? t("Link copied.") : `${text} ${t("Link copied.")}`);
    } catch {
      setCopy("blocked");
    }
  };

  const copied = copy === "copied";
  return (
    <div className="as-share-access">
      {canChange ? (
        <label>
          {t("Who can open it")}
          <select
            aria-describedby={explanation}
            disabled={busy || needsRefresh}
            onChange={(event) => {
              const selected = event.currentTarget.value;
              if (!isAccessSetting(selected)) return;
              setChoice({previous: artifact.accessSetting, selected, versionId: current.version.id});
              setError(null);
              setSaved(null);
            }}
            ref={select}
            value={selection}
          >
            {mayChangeRestriction(principal, artifact) ? (
              <option value="restricted">{owner ? t("Only me") : t("Only the owner")}</option>
            ) : null}
            <option value="account_required">{t("Project: each person in this project")}</option>
            <option value="public_link">{t("Public: anyone with the link")}</option>
          </select>
        </label>
      ) : null}
      <div className="as-share-access__audience">
        <AccessIcon access={selection} />
        <p id={explanation}>
          {local && selection === "public_link" ? t("The page opens without an account.") : audience(selection, owner)}
          {agentLosesIt ? ` ${t("Your AI cannot open or change the page with this choice.")}` : null}
        </p>
      </div>
      {local && selection !== "restricted" ? (
        <p className="as-share-access__warning">
          {t("This link opens only on this computer. It does not open for another person.")}
          {" "}{t("To show the page to someone, send its file. Download file is in the ··· menu.")}
        </p>
      ) : null}
      {effect === "" ? null : <p className="as-share-access__warning">{effect}</p>}
      {visitorData === "" ? null : <p className="as-share-access__warning">{visitorData}</p>}
      {error !== null || changed ? (
        <div className="as-share-message" data-tone="error" role="alert">
          <p>{error ?? t("The current version changed.")}</p>
          {needsRefresh ? (
            <>
              <p>{t("The current version could not be refreshed.")}</p>
              <button className="as-button" disabled={busy} onClick={() => void refresh()} type="button">
                {t("Refresh")}
              </button>
            </>
          ) : changed || choice === null ? (
            <p>{busy ? t("Checking the current version…") : t("Check who can open it and choose again.")}</p>
          ) : null}
        </div>
      ) : null}
      {copy === "blocked" && !unsaved ? <CopyField denied label={t("link")} value={link} /> : (
        <button
          className="as-button as-button--primary"
          disabled={needsRefresh}
          onClick={() => void share()}
          type="button"
        >
          {unsaved && selection === "restricted" ? null : <Icon icon={copied ? CheckIcon : CopyIcon} size={16} />}
          {busy ? t("Working…") : copied ? t("Link copied") : !unsaved
            ? t("Copy link")
            : selection === "restricted" ? t("Save") : t("Save and copy link")}
        </button>
      )}
      {saved === null ? null : <p className="as-share-message" data-tone="notice">{saved}</p>}
      <span className="as-visually-hidden" role="status">
        {saved}
      </span>
    </div>
  );
}

/** What a person without an account sees of the data that the page keeps. */
function useVisitorData({id, projectId}: ArtifactDetails["artifact"], open: boolean): string {
  const [levels, setLevels] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    void (async () => {
      try {
        const {declaration} = await api.artifactRuntime(projectId, id);
        if (active) setLevels(Object.values(declaration?.data.collections ?? {}).map(({read}) => read));
      } catch {
        // Without an answer, Share works as before and says nothing about the data.
      }
    })();
    return () => { active = false; };
  }, [id, open, projectId]);
  if (!open || levels.length === 0) return "";
  if (levels.every((read) => read === "public")) {
    return t("This page keeps data. A person without an account sees the data, but cannot change it.");
  }
  return levels.includes("public")
    ? t("This page keeps data. A person without an account sees only a part of the data, and cannot change it.")
    : t("This page keeps data. A person without an account does not see the data.");
}

function isAccessSetting(value: string): value is AccessSetting {
  return value === "restricted" || value === "account_required" || value === "public_link";
}

function audience(setting: AccessSetting, owner: boolean): string {
  if (setting === "public_link") {
    return t("Anyone who can reach this server can open the page without an account. Members can also comment.");
  }
  if (setting === "account_required") {
    return t("Each person who enters this project can open the link and comment.");
  }
  return owner
    ? t("Only you and the server administrators can open the link.")
    : t("Only the owner and the server administrators can open the link.");
}

/** What the change does that the person cannot see in the new setting. */
function consequence(from: AccessSetting, to: AccessSetting, local: boolean): string {
  if (to === "restricted") {
    return t("The other people in the project will lose access. Any copy in the Git history mirror will be removed.");
  }
  const discussion = from === "restricted"
    ? `${t("Each person in the project will also see previous versions and comments.")} `
    : "";
  return to === "public_link"
    ? `${discussion}${local ? "" : t("Anyone can forward the link.")}`.trim()
    : from === "public_link"
      ? t("Copies that people already downloaded cannot be recalled.")
      : discussion.trim();
}
