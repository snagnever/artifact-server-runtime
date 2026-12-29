import {z} from "zod";

/** Describes to an agent how it tests a page before the publication. */
export const pageTestGuideSchema = z.object({
  controls: z.array(z.string()),
  kit: z.string(),
  script: z.string(),
  settings: z.string(),
  steps: z.array(z.string()),
}).strict();

/** Describe the local test of a page, with the script of this installation. */
export function pageTestGuide(
  applicationUrl: URL,
): z.infer<typeof pageTestGuideSchema> {
  return {
    controls: [
      "window.artifactServerTest.calls() returns each request of the page as {operation, request, error}; error is null or the code that the page got",
      "window.artifactServerTest.changeAs(visitorId, {collection, id, value}) writes a shared document as another person, and value null deletes it; watch then gives the page the change",
      "window.artifactServerTest.presentAs(visitorId, state) shows another person who has the page open, and state null removes the person; sendAs(visitorId, topic, value) sends an event from the page of that person",
      "window.artifactServerTest.configure({answers, failures}) changes the answers or the failures while the page is open; failures replaces the earlier failures",
      "window.artifactServerTest.documents() returns each document of the test",
      "window.artifactServerTest.reset() makes the next reload start again with test.json",
    ],
    kit: new URL("/page-kit/1.css", applicationUrl).href,
    script: new URL("/page-test.js", applicationUrl).href,
    settings:
      'test.json is {declaration, visitor: {name, role, visitorId, email}, people: [{visitorId, name}], documents: [{collection, id, author, value, scope}], projectFiles: [{artifactId, name, files: [{path, mediaType, text}]}], answers: {agent, consent, email, refuse, speech}, failures: {operation: code}}. Only declaration is necessary, and it is the one that you send to artifact_set_runtime. role is member, manager, or public (the public viewer). refuse is an array of agent, comments, device, downloads, publish, and questions. answers.agent is the answer to each question of agent.ask; with null, the questions wait until configure sets a text, and a text that does not match the schema gives a warning in the console. scope is shared, the default, or personal. An operation is the name of the function after window.artifactServer, without data, shared, and personal: {"set": "quota_exceeded", "query": "failed", "profile.me": "consent_required", "device.takePhoto": "unavailable", "files.upload": "too_large", "publish.save": "conflict"}. For presence.watch and events.on, the name is presence.start. A wrong name gives an error in the console.',
    steps: [
      "Use this test if you have files and a browser on the same computer. It needs no publication and no account.",
      "Download script to .artifactserver/runtime.js in the directory of the page, and write .artifactserver/test.json next to it. If the page uses the kit, also download kit to .artifactserver/kit/1.css.",
      "Serve the directory with a static server on a free port, for example python3 -u -m http.server 0 --bind 127.0.0.1 --directory page > server.log 2>&1 &, and read the port in server.log. Then open the page. A file: address does not work.",
      "Read the console. A message that starts with Page test names a wrong setting or a function that does not work in Review.",
      "Test the page as a member and as a manager, with consent false, and with one failure for each call that can fail.",
      "Delete the directory .artifactserver before you publish. The server refuses it.",
      "The test keeps documents and questions until the tab closes. It shows no text about how to connect an agent. It keeps no uploaded files after a reload, saves no download, and has no quota and no write limit. publish.save changes no file and does not start the page again, as Review does, so also change the file and reload. The layout of Review and a real device are not a part of it, so open the published page in Review also.",
    ],
  };
}
