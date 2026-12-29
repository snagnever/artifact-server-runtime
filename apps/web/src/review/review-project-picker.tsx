import {CheckIcon, ChevronDownIcon, FolderCogIcon, PlusIcon, SettingsIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {type FormEvent, useMemo, useState} from "react";

import {type Project} from "@/api/client";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {Separator} from "@/components/ui/separator";
import {t} from "@/language/language";
import {errorText} from "@/lib/presentation";
import {projectSettingsHref} from "./review-routes.ts";

interface ReviewProjectPickerProps {
  readonly canCreate: boolean;
  readonly canManage: boolean;
  readonly onCreate: (name: string) => Promise<Project>;
  readonly onSelect: (projectId: string) => void;
  readonly projects: readonly Project[];
  readonly selectedProjectId: string;
}

/** Switch project context and provide the review application's project-creation entry point. */
export function ReviewProjectPicker({
  canCreate,
  canManage,
  onCreate,
  onSelect,
  projects,
  selectedProjectId,
}: ReviewProjectPickerProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerScreen, setPickerScreen] = useState<"create" | "projects">("projects");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const selectedProject = projects.find((project) => project.id === selectedProjectId)
    ?? null;
  const orderedProjects = useMemo(
    () => [...projects].toSorted((left, right) => {
      if (left.archivedAt === null && right.archivedAt !== null) return -1;
      if (left.archivedAt !== null && right.archivedAt === null) return 1;
      return left.name.localeCompare(right.name);
    }),
    [projects],
  );

  const chooseProject = (projectId: string): void => {
    setPickerOpen(false);
    onSelect(projectId);
  };
  const showCreateForm = (): void => {
    setError(null);
    setPickerScreen("create");
  };
  const changePickerOpen = (open: boolean): void => {
    if (!open && !creating) {
      setName("");
      setError(null);
      setPickerScreen("projects");
    }
    setPickerOpen(open);
  };
  const createProject = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName === "" || creating) return;
    setCreating(true);
    setError(null);
    try {
      const project = await onCreate(trimmedName);
      setPickerOpen(false);
      setPickerScreen("projects");
      setName("");
      onSelect(project.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Project creation failed.")));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Popover onOpenChange={changePickerOpen} open={pickerOpen}>
      <PopoverTrigger
        aria-label={t("Current project: {name}", {name: selectedProject?.name ?? t("none")})}
        className="as-project-trigger"
      >
        <span>{selectedProject?.name ?? t("Select project")}</span>
        <Icon icon={ChevronDownIcon} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="as-project-popover"
        data-screen={pickerScreen}
        sideOffset={7}
      >
        {pickerScreen === "projects"
          ? (
            <>
              <PopoverTitle className="sr-only">{t("Projects")}</PopoverTitle>
              <div aria-label={t("Projects")} className="as-project-list" role="listbox">
                {orderedProjects.map((project) => {
                  const selected = project.id === selectedProjectId;
                  return (
                    <button
                      aria-selected={selected}
                      className="as-project-option"
                      key={project.id}
                      onClick={() => chooseProject(project.id)}
                      role="option"
                      type="button"
                    >
                      <span className="as-project-option__identity">
                        <span>{project.name}</span>
                        {project.archivedAt === null
                          ? null
                          : <span className="as-project-option__status">{t("Archived")}</span>}
                      </span>
                      {selected
                        ? <Icon icon={CheckIcon} />
                        : null}
                    </button>
                  );
                })}
              </div>
              {canCreate ? (
                <>
                  <Separator />
                  <div className="as-project-actions">
                    {selectedProject === null || !canManage ? null : (
                      <a
                        className="as-project-action"
                        href={projectSettingsHref(selectedProject.id)}
                        onClick={() => setPickerOpen(false)}
                      >
                        <Icon icon={SettingsIcon} />
                        <span>{t("Project settings")}</span>
                      </a>
                    )}
                    {canManage ? (
                      <a
                        className="as-project-action"
                        href="/review/settings/projects"
                        onClick={() => setPickerOpen(false)}
                      >
                        <Icon icon={FolderCogIcon} />
                        <span>{t("Manage projects")}</span>
                      </a>
                    ) : null}
                    <button
                      className="as-project-action as-project-action--create"
                      onClick={showCreateForm}
                      type="button"
                    >
                      <Icon icon={PlusIcon} />
                      <span>{t("New project")}</span>
                    </button>
                  </div>
                </>
              ) : null}
            </>
          )
          : (
            <form className="flex flex-col gap-4" onSubmit={(event) => void createProject(event)}>
              <PopoverTitle className="as-visually-hidden">{t("Create project")}</PopoverTitle>
              {error === null
                ? null
                : (
                  <Alert variant="destructive">
                    <AlertDescription>{errorText(error)}</AlertDescription>
                  </Alert>
                )}
              <FieldGroup>
                <Field data-invalid={error !== null}>
                  <FieldLabel
                    className="as-visually-hidden"
                    htmlFor="review-new-project-name"
                  >
                    {t("Project name")}
                  </FieldLabel>
                  <Input
                    aria-invalid={error !== null}
                    autoFocus
                    autoComplete="off"
                    id="review-new-project-name"
                    maxLength={120}
                    onChange={(event) => setName(event.currentTarget.value)}
                    placeholder={t("Project name")}
                    value={name}
                  />
                  <FieldError>
                    {name.length > 120 ? t("Use 120 characters or fewer.") : null}
                  </FieldError>
                </Field>
              </FieldGroup>
              <div className="flex justify-end gap-2">
                <Button
                  disabled={creating}
                  onClick={() => {
                    setError(null);
                    setName("");
                    setPickerScreen("projects");
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("Back")}
                </Button>
                <Button disabled={creating || name.trim() === ""} size="sm" type="submit">
                  {creating ? t("Creating…") : t("Create project")}
                </Button>
              </div>
            </form>
          )}
      </PopoverContent>
    </Popover>
  );
}
