import {CheckIcon, ChevronDownIcon, FolderCogIcon, PlusIcon, SettingsIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {type FormEvent, useMemo, useState} from "react";

import type {Project, ProjectAccess} from "@/api/client";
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
import {ClosedProjectMark, ProjectAccessChoice} from "./project-access-choice.tsx";
import {arrangeProjects} from "./project-list.ts";
import {projectName} from "./project-name.ts";
import {projectSettingsHref} from "./review-routes.ts";

/** A shorter list needs no search. */
const searchFromProjects = 6;

interface ReviewProjectPickerProps {
  /** Whether the person creates projects, and renames the ones that they enter. */
  readonly canCreate: boolean;
  readonly onCreate: (name: string, access: ProjectAccess) => Promise<Project>;
  readonly onSelect: (projectId: string) => void;
  readonly projects: readonly Project[];
  readonly selectedProjectId: string;
}

/** Switch project context and provide the review application's project-creation entry point. */
export function ReviewProjectPicker({
  canCreate,
  onCreate,
  onSelect,
  projects,
  selectedProjectId,
}: ReviewProjectPickerProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerScreen, setPickerScreen] = useState<"create" | "projects">("projects");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<ProjectAccess>("open");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const selectedProject = projects.find((project) => project.id === selectedProjectId)
    ?? null;
  const selectedName = selectedProject === null ? null : projectName(selectedProject);
  const {active, archived} = useMemo(() => arrangeProjects(projects, search), [projects, search]);

  const chooseProject = (projectId: string): void => {
    setPickerOpen(false);
    onSelect(projectId);
  };
  const option = (project: Project) => {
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
        <span className="as-project-option__identity">{projectName(project)}</span>
        <ClosedProjectMark project={project} />
        {selected ? <Icon icon={CheckIcon} /> : null}
      </button>
    );
  };
  const showCreateForm = (): void => {
    setError(null);
    setPickerScreen("create");
  };
  const changePickerOpen = (open: boolean): void => {
    if (!open && !creating) {
      setName("");
      setAccess("open");
      setSearch("");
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
      const project = await onCreate(trimmedName, access);
      setPickerOpen(false);
      setPickerScreen("projects");
      setName("");
      setAccess("open");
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
        aria-label={t("Current project: {name}", {name: selectedName ?? t("none")})}
        className="as-project-trigger"
      >
        <span>{selectedName ?? t("Select project")}</span>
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
              {projects.length < searchFromProjects ? null : (
                <Input
                  aria-label={t("Search projects")}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  placeholder={t("Search by name")}
                  type="search"
                  value={search}
                />
              )}
              {active.length === 0 && archived.length === 0
                ? <p className="as-project-empty" role="status">{t("No matching projects")}</p>
                : (
                  <div aria-label={t("Projects")} className="as-project-list" role="listbox">
                    {active.map(option)}
                    {archived.length === 0 ? null : (
                      <div aria-label={t("Archived projects")} className="as-project-list" role="group">
                        <span aria-hidden="true" className="as-project-list__title">{t("Archived projects")}</span>
                        {archived.map(option)}
                      </div>
                    )}
                  </div>
                )}
              {canCreate ? (
                <>
                  <Separator />
                  <div className="as-project-actions">
                    {selectedProject === null ? null : (
                      <a
                        className="as-project-action"
                        href={projectSettingsHref(selectedProject.id)}
                        onClick={() => setPickerOpen(false)}
                      >
                        <Icon icon={SettingsIcon} />
                        <span>{t("Project settings")}</span>
                      </a>
                    )}
                    <a
                      className="as-project-action"
                      href="/review/settings/projects"
                      onClick={() => setPickerOpen(false)}
                    >
                      <Icon icon={FolderCogIcon} />
                      <span>{t("Manage projects")}</span>
                    </a>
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
              <ProjectAccessChoice disabled={creating} onChange={setAccess} value={access} />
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
