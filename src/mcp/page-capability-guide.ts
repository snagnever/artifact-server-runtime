import {z} from "zod";

import {
  availableCapabilities,
  publicViewerCapabilities,
} from "../application/runtime-declaration.js";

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
  },
  downloads: {
    declaration: '"downloads": {}. It has no settings.',
    interface: [
      "await window.artifactServer.downloads.save({name, content, mediaType}) offers one file; content is a string or a Blob of at most 50 MiB, and mediaType is optional",
      "Review or the public viewer shows the name, the type, and the size, and the person confirms each file. The promise resolves with {name, size} after the person saves it. The name has no path separators and no control characters, so it can differ from the name that the page sent.",
      "declined means that the person did not save the file. After 3 refusals in a row, each call fails with declined until the person opens the artifact again, so tell the person to open it again if no question appears. conflict means that another confirmation is open, so offer one file at a time.",
      "Call save from a click on a button. A download link of the page itself does not work in Review.",
    ],
  },
  interface: {
    declaration:
      '"interface": {"hide": []}. hide can have "share", "comments", and "people". Review then hides its own buttons for these panels, so the page must draw them. The person can always show the buttons again.',
    interface: [
      'await window.artifactServer.interface.open(panel) opens the panel "share", "comments", or "people" of Review. share has the links, comments has the comment threads, and people has the access to the artifact.',
      "It fails with conflict while a confirmation is open. In the public viewer, it fails with access_denied, so draw these buttons only if capabilities() contains interface.",
    ],
  },
} satisfies Record<
  (typeof availableCapabilities)[number],
  Pick<z.infer<typeof capabilityGuideSchema>, "declaration" | "interface">
>;

/** Every capability that a declaration on this server can name. */
export const capabilityGuide = availableCapabilities.map((name) => {
  const {declaration, interface: calls} = guides[name];
  return {declaration, interface: calls, name, publicViewer: publicViewerCapabilities.includes(name)};
});
