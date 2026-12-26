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
  device: {
    declaration:
      '"device": {"use": ["camera"]}. use can have "camera", "microphone", "speech", and "motion". Name only the ones that the page needs.',
    interface: [
      "Review uses the device and shows its own controls above the page. The page itself has no permission, so getUserMedia and SpeechRecognition fail there.",
      "await window.artifactServer.device.takePhoto() returns one JPEG image as a Blob of at most 10 MiB. Show it with URL.createObjectURL.",
      "await window.artifactServer.device.recordAudio({maximumSeconds}) returns one recording as a Blob; maximumSeconds is optional and at most 300, and the recording ends itself there and is kept. The type depends on the browser, such as audio/webm or audio/mp4, so read blob.type.",
      "await window.artifactServer.device.listen({language}) returns {text} from speech; text is never empty, and language is optional, such as pt-BR.",
      "const {stop} = await window.artifactServer.device.watchMotion(callback) calls callback up to 30 times per second with {acceleration, accelerationIncludingGravity, rotationRate, orientation, time}; each of the first four can be null. The fields of the first two are {x, y, z} in m/s², and the fields of the next two are {alpha, beta, gamma} in degrees (rotationRate in degrees per second). callback(null) comes one time at the end of the watch, also after stop(), which returns a promise. Only one watch can be active, and the other calls work during a watch.",
      "await window.artifactServer.device.request(names) is optional. It asks for the browser permissions before the first use and returns an object such as {camera: \"granted\"}; a value is granted, denied, or unavailable.",
      "declined means that the person or the browser refused. After 3 refusals in a row, each call fails with declined until the person opens the artifact again. unavailable means that the browser or the device does not have the function, which is usual for motion on a computer, so give another way to enter the data. conflict means that Review shows another confirmation.",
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
