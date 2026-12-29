import {LockIcon} from "lucide-react";
import {useId} from "react";

import type {Project, ProjectAccess} from "@/api/client";
import {Icon} from "@/components/icon";
import {type PlainMessage, t} from "@/language/language";

const choices = [
  {access: "open", label: "Open##a project", text: "Each member can enter."},
  {
    access: "closed",
    label: "Closed##a project",
    text: "Only the people you add can enter. Admins and owners also enter.",
  },
] as const satisfies readonly {
  readonly access: ProjectAccess;
  readonly label: PlainMessage;
  readonly text: PlainMessage;
}[];

/** Who can enter a new project. */
export function ProjectAccessChoice({disabled, onChange, value}: {
  readonly disabled: boolean;
  readonly onChange: (access: ProjectAccess) => void;
  readonly value: ProjectAccess;
}) {
  const id = useId();
  return (
    <fieldset className="as-project-access" disabled={disabled}>
      <legend>{t("Who can enter")}</legend>
      {choices.map(({access, label, text}) => (
        <label key={access}>
          <input
            aria-describedby={`${id}-${access}`}
            aria-label={t(label)}
            checked={access === value}
            name={id}
            onChange={() => onChange(access)}
            type="radio"
            value={access}
          />
          <span>
            <strong>{t(label)}</strong>
            <span id={`${id}-${access}`}>{t(text)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A lock after the name of a closed project. An open project has no mark. */
export function ClosedProjectMark({project}: {readonly project: Project}) {
  if (project.access === "open") return null;
  const label = t("Closed project");
  return (
    <span aria-label={label} className="as-project-closed" role="img" title={label}>
      <Icon icon={LockIcon} size={14} />
    </span>
  );
}
