import {z} from "zod";

import {personName} from "@/language/server-text";

const roleSchema = z.enum(["administrator", "member", "owner"]);

/** Validates the name, the email, and the role of the person who reads. */
export const ownAccountSchema = z.object({
  displayName: z.string().transform(personName),
  email: z.string(),
  role: roleSchema,
});

/** Validates one owner or admin whom a person can ask. */
export const listedAdministratorSchema = z.object({
  displayName: z.string().transform(personName),
  email: z.string(),
  id: z.string(),
  role: roleSchema,
});

/** The account of the person who reads. */
export type OwnAccount = z.infer<typeof ownAccountSchema>;
/** One owner or admin whom a person can ask. */
export type ListedAdministrator = z.infer<typeof listedAdministratorSchema>;
