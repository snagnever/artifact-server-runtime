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
      '"device": {"use": ["camera"]}. use can have "camera", "microphone", "speech" (dictation: text from speech), and "motion". Name only the ones that the page needs.',
    interface: [
      "Review uses the device and shows its own controls above the page. The page itself has no permission, so getUserMedia and SpeechRecognition fail there.",
      "await window.artifactServer.device.takePhoto() returns one JPEG image as a Blob of at most 10 MiB. Show it with URL.createObjectURL.",
      "await window.artifactServer.device.recordAudio({maximumSeconds}) returns one recording as a Blob; maximumSeconds is optional and at most 300, and the recording ends itself there and is kept. The type depends on the browser, such as audio/webm or audio/mp4, so read blob.type.",
      "await window.artifactServer.device.listen({language}) returns {text} from speech; text is never empty, and language is optional, such as pt-BR.",
      "To read text aloud, use window.speechSynthesis in the page. It needs no capability and no consent. Its voices can arrive after the page loads, so read getVoices() again at each voiceschanged event, and hide the button while no voice has the language of the text. Call speak from a click, set lang and voice, end with cancel(), which causes an error event and no end event, and prefer a voice with localService true, because another voice sends the text to a service of its vendor.",
      "const {stop} = await window.artifactServer.device.watchMotion(callback) calls callback up to 30 times per second with {acceleration, accelerationIncludingGravity, rotationRate, orientation, time}; each of the first four can be null. The fields of the first two are {x, y, z} in m/s², and the fields of the next two are {alpha, beta, gamma} in degrees (rotationRate in degrees per second). callback(null) comes one time at the end of the watch, also after stop(), which returns a promise. Only one watch can be active, and the other calls work during a watch.",
      "await window.artifactServer.device.request(names) is optional. It asks for the browser permissions before the first use and returns an object such as {camera: \"granted\"}; a value is granted, denied, or unavailable.",
      "declined means that the person or the browser refused. After 3 refusals in a row, each call fails with declined until the person opens the artifact again. unavailable means that the browser or the device does not have the function, which is usual for motion on a computer, so give another way to enter the data. conflict means that Review shows another confirmation.",
    ],
  },
  files: {
    declaration:
      '"files": {"read": "member", "write": "author"}. The levels are the ones of a shared collection. With write author, each person can delete only the files that they uploaded, and the owner and the administrators can delete each file.',
    interface: [
      "await window.artifactServer.files.upload(blob, {name}) stores one Blob or File in the artifact and returns {id, name, mediaType, size, sha256, author, createdAt}. name is optional for a File. The media type is blob.type. A text or data file, such as .md, .csv, .tsv, or .json, gets the type of its name if the browser gives no reliable type.",
      "await window.artifactServer.files.list({cursor, limit}) returns {files, nextCursor} with the newest file first; limit is at most 200, and nextCursor is null at the end. await window.artifactServer.files.delete(id) returns {existed}.",
      "window.artifactServer.files.url(id) returns the address of a file at once, for <img src>, <video src>, or fetch. To show a Markdown, CSV, or JSON file, read it with fetch(url).then((response) => response.text()) and treat it as data: set it with textContent, or sanitize the HTML that a Markdown library makes from it. Store the ID in a document, not the address, because the address changes each time the person opens the artifact.",
      "The default limits are 32 MiB for one file, 5,000 files, and 1 GiB for each artifact (20 MiB and 100 MiB on Cloudflare). Above them, upload fails with too_large or quota_exceeded.",
      "Images, audio, video, PDF, and plain text open in the browser. Each other type only downloads. An SVG file with a script, an event attribute, or an external reference fails with file_refused.",
      "Without an account, a page can list and show files only if read is public, and upload and delete fail with access_denied.",
      "An agent uses the same files with file_upload, file_list, file_read, file_copy, and file_delete. The author is then the visitor ID of the agent's principal, and profile.get returns its name only after that person accepted the declaration in Review.",
    ],
  },
  presence: {
    declaration:
      '"presence": {"topics": ["cursor"]}. topics names the events that the page sends, at most 20. Leave it out if the page only shows who has it open. Add "agent": true if the page also sends messages to an agent. Add "profile": {} to also get the names of the people.',
    interface: [
      "const stop = window.artifactServer.presence.watch(callback, onError) calls callback with an array of {visitorId, name, state} immediately and after each change. It has the person who uses the page too. name is present only with the profile capability. state is {} until a page sets it.",
      "await window.artifactServer.presence.set(state) replaces the state of the person, for example {\"editing\": \"title\"}. state is a JSON object of at most 1 KiB. A person who has the page open two times has one entry, and the last state applies. So do not set an empty state when the page starts: it erases the state of the other tab.",
      "const stop = window.artifactServer.events.on(topic, callback, onError) calls callback(value, {visitorId}) for each event that another open page sends. The page does not receive its own events, so show its own action immediately.",
      "await window.artifactServer.events.send(topic, value) sends a JSON value of at most 4 KiB. One person can send 60 events in 60 seconds in one artifact, and more fail with rate_limited, so do not send each movement of the pointer.",
      "Changes and events arrive after 1 to 2 seconds. An event can be lost, and a page that opens later does not get it, so store in a document each thing that must stay.",
      "A person appears after the first call of presence.watch, presence.set, or events.on, and disappears at most 30 seconds after the page closes, the browser tab is hidden, or the person loses the access. When the tab is visible again, the person returns with the last state that this page set.",
      "Use the state for something that lasts, such as a raised hand, because each person who opens the page later gets it too. Use an event for something that happens one time, such as a signal to look at a line.",
      "With \"agent\": true, await window.artifactServer.agent.send({text}) proposes a message of at most 2,000 characters. Review shows the complete text, and the person selects one of the connected agents and sends it. It then returns {sent: true}. It fails with declined if the person refuses, and with unavailable if no agent is connected. An agent without a live connection counts as connected only in the 90 seconds after its last list or claim call of dispatch_inbox, so show a clear message for unavailable. The page gets no answer: ask the agent in the text to publish a new version, write a document, or reply to a comment.",
      "An agent gets this message from dispatch_inbox as an item of the kind page_message.",
      "The public viewer has no presence, no events, and no messages to an agent.",
    ],
  },
  questions: {
    declaration: '"questions": {}. It has no settings.',
    interface: [
      "await window.artifactServer.agent.ask({text, schema, reference}, {signal}) sends a question to an agent of the person and waits for the answer. It returns {id, reference, text, value}. text has at most 16 KiB. schema is optional: with a JSON Schema of at most 16 KiB, the answer is JSON, and value has the parsed value. Without schema, value is null. reference is optional: a text of at most 200 characters for the page alone, for example the ID of the row that the answer belongs to. The agent does not get it. The keywords $ref, pattern, and patternProperties fail with invalid_request.",
      "Review shows the complete text and the schema. The person selects one of the connected agents that work for this person, and confirms each question. Put all the data that the agent needs in the text, because the agent sees only the text, the schema, and the artifact.",
      "An answer can take minutes, so show that the page waits, and keep the rest of the page usable. The answer comes one time and complete, not word for word. It is the text of an agent and can be wrong: show it with textContent, not as HTML, and let the person check it before the page stores it.",
      "If the page closes, the question continues. When the page starts, await window.artifactServer.agent.questions() returns an array of {id, reference, state, text, createdAt, answer} for this person in this artifact, the oldest first. answer is {text, value} or null, and state is waiting, reading, answered, failed, or canceled. While a question from an earlier visit is waiting or reading, call it again every 5 seconds. It keeps a question for 24 hours after its end, so store an answer that must stay in a document. No other person can read these questions.",
      "signal is optional: abort() of its AbortController ends the call with its AbortError and cancels the question. await window.artifactServer.agent.cancel(id) cancels a question that agent.questions() returned.",
      "declined means that the person refused, or canceled the question in Review. If no agent of the person is connected, Review shows how to connect one, and the page gets unavailable only if the person closes that text. failed means that the agent could not answer, or that it was not connected for 15 minutes. limit_reached means 5 open questions of this person in the artifact, and rate_limited means 30 questions in one hour. conflict means that Review shows another confirmation.",
      "An agent works for a person if it uses an API key of that person. In an installation with one member, each agent works for that member. An agent gets the question from dispatch_inbox as an item of the kind page_question and answers with the operation answer. An agent that reads its mailbox only when somebody asks it to needs that request, so tell the person to ask the agent to read its Artifact Server inbox.",
      "To give work to an agent without an answer in the page, use agent.send of the capability presence.",
    ],
  },
  comments: {
    declaration: '"comments": {}. It has no settings.',
    interface: [
      "await window.artifactServer.comments.propose({body, element}) shows a comment in Review, outside the page. The person can change the text, and Review stores it with the person as author only after the person posts it. It then returns {stored: true}. body has 1 to 8,192 characters.",
      "await window.artifactServer.comments.open({element}) opens the empty comment field of Review. It returns null when the field is open, and never tells the page whether the person posted a comment. The first call of either function waits until the person accepts the declaration.",
      "element is optional and is a DOM element of the page, such as document.getElementById(\"total\"). The comment then has a mark at that element. Give the element an id that stays the same: without an id, the mark is lost when its text changes, and an element without an id and without a text fails with invalid_request. Without element, the comment is on the whole version.",
      "declined means that the person did not post it. After 3 refusals in a row, each call fails with declined until the person opens the artifact again. conflict means that Review shows another confirmation. access_denied means that the person cannot comment on this artifact, although capabilities() names comments.",
      "A page cannot read, change, or resolve comments. An agent reads them with comment_list, and anchor.proposedBy is \"page\" for a comment that a page proposed.",
    ],
  },
  publish: {
    declaration: '"publish": {}. It has no settings.',
    interface: [
      "await window.artifactServer.publish.save({files: [{path, text, mediaType}], remove: [path]}) publishes a new version of this artifact. files has 1 to 50 text files with at most 1 MiB together; mediaType and remove are optional. Each file that the call does not name stays the same.",
      "Review shows each added, changed, and removed file with its changed lines, and the person accepts or refuses all of them together. The person is the publisher, and the version has publishedByPage true. The promise resolves with {number, versionId}, and Review then opens the new version, so the page starts again and a message of the old page disappears. Show the state from the saved file, such as its date.",
      "To read a text file of the version that the page shows, use fetch(new URL(\"data.json\", document.baseURI)). This also works in the public viewer. Keep the content that changes in its own file, such as data.json, and publish only that file. Do not publish document.documentElement.outerHTML: Review adds elements to the open page, and they must not be in the file.",
      "conflict means that the page does not show the current version, or that Review shows another confirmation. A link with a version ID always opens that version, so tell the person to open the current one with More > Version history. declined means that the person did not accept the change; after 3 refusals in a row, each call fails with declined until the person opens the artifact again. invalid_request means a wrong path, two entries with the same path, or a path in remove that the version does not have. access_denied means that the person cannot publish. Each signed-in person who can open the artifact can publish, unless its project is archived; the public viewer has no publication. too_large means more than 1 MiB of text.",
      "A page cannot change its declaration, its visibility, its name, or its tags. Use documents for data that many people change, because each version needs one confirmation.",
    ],
  },
  projectFiles: {
    declaration:
      '"projectFiles": {"artifacts": ["art_example"]}. artifacts has 1 to 20 IDs of other artifacts of the same project. The server does not check the IDs when you set the declaration: read runtime.projectFiles in artifact_get, which names the ones that you can read and counts the others.',
    interface: [
      "await window.artifactServer.projectFiles.list(artifactId) returns {name, number, versionId, files: [{path, mediaType, size, sha256}]} for the current version of the other artifact, with all of its files.",
      "await window.artifactServer.projectFiles.read(artifactId, path, {offset}) returns {content, mediaType, offset, nextOffset, size, sha256, versionId}. content is a Blob with up to 1 MiB, so use await content.text() or URL.createObjectURL(content). offset is optional. It can be each byte from 0 to size, so a page can read only the end of a log. The calls can run in parallel.",
      "For a larger file, call read again with offset: nextOffset until nextOffset is null, and join the parts with new Blob(parts, {type: mediaType}) before you read the text. If versionId changes between two parts, somebody published a new version: start again.",
      "The server uses the access of the person who has the page open. not_found means that the file does not exist, or that this person cannot open the other artifact, so show the rest of the page. not_declared means that the declaration does not name the ID. invalid_request means a wrong ID, path, or offset.",
      "Review names the artifacts in the consent request, but only the ones that the person can open. The page receives no change automatically: call list again and compare versionId. Do not copy the content into shared documents unless each reader of this page can also read the other artifact.",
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
