import {z} from "zod";

const openSourcePackageSchema = z.object({
  /** The short name of the license, such as `MIT`. */
  license: z.string(),
  name: z.string(),
  text: z.string(),
  version: z.string(),
}).readonly();

const openSourceLicensesSchema = z.object({
  /** The licenses of Artifact Server, the original project. */
  original: z.string(),
  packages: z.array(openSourcePackageSchema).min(1).readonly(),
}).readonly();

export type OpenSourcePackage = z.infer<typeof openSourcePackageSchema>;

/** The content of `licenses.json`, which each build of the interface makes. */
export type OpenSourceLicenses = z.infer<typeof openSourceLicensesSchema>;

export async function loadOpenSourceLicenses(): Promise<OpenSourceLicenses> {
  const response = await fetch("/licenses.json");
  if (!response.ok) throw new Error(`licenses.json: ${response.status}`);
  return openSourceLicensesSchema.parse(await response.json());
}
