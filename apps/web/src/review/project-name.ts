import type {Project} from "@/api/client";
import {t} from "@/language/language";

/** The project that each server starts with (`src/core/model.ts`). */
const firstProjectId = "prj_default";

/**
 * The name to show. The server gives the first project a name in English, so
 * the interface translates that name until a person changes it.
 */
export function projectName({id, name}: Pick<Project, "id" | "name">): string {
  if (id !== firstProjectId) return name;
  if (name === "Default") return t("Default##the first project");
  if (name === "General") return t("General##the first project");
  return name;
}
