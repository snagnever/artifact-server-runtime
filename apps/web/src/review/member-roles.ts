import type {MembershipRole} from "@/api/client";
import type {PlainMessage} from "@/language/language";

/** The name of each role in the interface. */
export const memberRoleLabels = {
  administrator: "Admin",
  member: "Member",
  owner: "Owner",
} as const satisfies Record<MembershipRole, PlainMessage>;
