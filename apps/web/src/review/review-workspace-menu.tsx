import {CheckIcon, ChevronDownIcon, LayoutGridIcon} from "lucide-react";
import {useEffect, useState} from "react";

import {api, type WorkspaceChoices} from "@/api/client";
import {Icon} from "@/components/icon";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {Separator} from "@/components/ui/separator";
import {t} from "@/language/language";

import {currentWorkspaceTitle} from "./own-account.tsx";

/** Read the workspaces of the person. A standalone installation has none, so its answer is null. */
export function useWorkspaceChoices(available: boolean): WorkspaceChoices | null {
  const [choices, setChoices] = useState<WorkspaceChoices | null>(null);
  useEffect(() => {
    let current = true;
    const read = async (): Promise<void> => {
      try {
        const next = await api.workspaces();
        if (current) setChoices(next);
      } catch {
        // The person continues in this workspace without the menu.
      }
    };
    if (available) void read();
    return () => {
      current = false;
    };
  }, [available]);
  return choices;
}

/** The name of the workspace in use. With another workspace, it opens the menu. */
export function ReviewWorkspaceName({choices}: {readonly choices: WorkspaceChoices}) {
  if (choices.workspaces.length > 1) return <ReviewWorkspaceMenu choices={choices} />;
  const title = currentWorkspaceTitle(choices);
  if (title === null) return null;
  return <strong className="as-catalog__title as-workspace-name" title={title}>{title}</strong>;
}

/** Change to another workspace of the person, without another login. */
function ReviewWorkspaceMenu({choices}: {readonly choices: WorkspaceChoices}) {
  const title = currentWorkspaceTitle(choices) ?? t("Workspaces");
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t("Current workspace: {name}", {name: title})}
        className="as-project-trigger as-workspace-trigger"
      >
        <span>{title}</span>
        <Icon icon={ChevronDownIcon} />
      </PopoverTrigger>
      <PopoverContent align="start" className="as-project-popover" sideOffset={7}>
        <PopoverTitle className="sr-only">{t("Workspaces")}</PopoverTitle>
        <ul aria-label={t("Workspaces")} className="as-project-list">
          {choices.workspaces.map(({current, enterUrl, name, title: label}) => (
            <li key={name}>
              <a
                aria-current={current ? "true" : undefined}
                className="as-project-option"
                href={current ? "/review" : enterUrl}
              >
                <span className="as-project-option__identity">{label}</span>
                {current ? <Icon icon={CheckIcon} /> : null}
              </a>
            </li>
          ))}
        </ul>
        <Separator />
        <div className="as-project-actions">
          <a className="as-project-action" href={choices.accountUrl}>
            <Icon icon={LayoutGridIcon} />
            <span>{t("All workspaces")}</span>
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
