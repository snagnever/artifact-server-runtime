import {z} from "zod";

import {availableCapabilities} from "../application/runtime-declaration.js";

/** Describes one capability to an agent that writes a page. */
export const capabilityGuideSchema = z.object({
  declaration: z.string(),
  interface: z.array(z.string()),
  name: z.enum(availableCapabilities),
  publicViewer: z.boolean(),
}).strict();

const guides = {
  profile: {
    declaration:
      '"profile": {"email": false}. With email true, Review asks each person a separate question about the email address.',
    interface: [
      "await window.artifactServer.profile.me() returns {visitorId, name, role}; name is always present; role is manager or member; email is present only if the declaration has email true and the person accepted that question",
      "await window.artifactServer.profile.find(text) returns an array of up to 20 {visitorId, name}; it finds the text in any part of the name and ignores case; text needs at least 2 characters",
      "await window.artifactServer.profile.get(visitorIds) returns an array of {visitorId, name} for up to 100 IDs, for example the author of each document",
      "find and get return only people who accepted the current declaration of this artifact. An ID without a name is not an error, so show a neutral text for it.",
      "Each call asks the person for consent, as whoami does, and fails with the error codes that artifactRuntime.bridge lists, such as consent_required when the person refused.",
    ],
    publicViewer: false,
  },
} satisfies Record<
  (typeof availableCapabilities)[number],
  Omit<z.infer<typeof capabilityGuideSchema>, "name">
>;

/** Every capability that a declaration on this server can name. */
export const capabilityGuide = availableCapabilities.map((name) => {
  const {declaration, interface: calls, publicViewer} = guides[name];
  return {declaration, interface: calls, name, publicViewer};
});
