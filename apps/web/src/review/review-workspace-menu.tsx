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

/**
 * Read the workspaces of the person. The answer is null when there is nothing
 * to change: in a standalone installation, or with only one workspace.
 */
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
  return choices !== null && choices.workspaces.length > 1 ? choices : null;
}

/** Change to another workspace of the person, without another login. */
export function ReviewWorkspaceMenu({choices}: {readonly choices: WorkspaceChoices}) {
  const selected = choices.workspaces.find(({current}) => current);
  const title = selected?.title ?? t("Workspaces");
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
