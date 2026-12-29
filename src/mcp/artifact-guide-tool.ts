import {z} from "zod";

import {artifactIcons} from "../core/artifact-icon.js";
import {artifactDesignFiles, artifactGuides} from "./artifact-guide-content.js";
import {readDesignSystemNotice} from "./design-system-tool.js";
import type {ToolGroupContext} from "./tool-group.js";
import {failureResult, readOnlyAnnotations} from "./tool-results.js";

/** The largest number of bytes in one guide, which an agent keeps in its context. */
export const maximumGuideBytes = 8 * 1_024;

const topics = artifactGuides.map(({topic}) => topic);

const topicList = [
  "Read only the topics that you need:",
  ...artifactGuides.map(({readWhen, topic}) => `- ${topic}: ${readWhen}`),
  `The icon of a page in the list is <meta name="artifact-icon" content="..."> with the name nearest to the subject: ${artifactIcons.join(", ")}. If no name fits, draw an SVG and send it as icon to artifact_publish_text, artifact_commit_upload, or artifact_set_icon.`,
  "Order of priority: the request of the user, the design system of their project, then the design language of these guides. Write the page in the language of the user.",
].join("\n");

/** The complete text of one guide. */
export function guideText(topic: string | undefined): string | undefined {
  const guide = artifactGuides.find((candidate) => candidate.topic === topic);
  return guide === undefined ? undefined : artifactDesignFiles[guide.path];
}

/** A guide with commands starts with the address that they need. */
function topicText(topic: string | undefined, applicationUrl: URL): string {
  const guide = guideText(topic);
  if (guide === undefined) return topicList;
  return topic === "simple"
    ? `SERVER in the commands of this guide is ${applicationUrl.origin}\n\n${guide}`
    : guide;
}

/** Register the tool that returns the guides for the author of a page. */
export function registerArtifactGuideTool(context: ToolGroupContext): void {
  context.register(
    "artifact_guide",
    {
      title: "Read a page guide",
      description:
        "Read a short guide before you write or restyle an HTML page. For a small page with one job, such as a shared list, a poll, a sign-up sheet, or a short text, read only the topic simple: it has a complete example with stored data, the local test, and the publication, so you need no other guide and not artifact_capabilities. The topic pages says what a page can load and what Review blocks: requests to other sites and dialogs such as alert do not work there, and localStorage keeps nothing after the page closes. The topic libraries says how to use Google Fonts, and which script hosts and JavaScript libraries work. The topic design is the design language: principles, scales, and how to give a page a character from its subject. The topic layouts has the order of the content for each type of page, and the topic kit has a base style sheet that the server delivers. For a larger page, read pages, design, layouts, and kit, unless the project has its own design system, and then check: look at the page in a browser and correct it until it has no defects. The topic themes has six ready sets of colors and type, charts helps with the form and the colors of a chart, and diagrams helps with a drawing in SVG. Without a topic, the result is the list of topics. If a project has a design system on this server, each result names it first. The guides are for you; write the page in the language of the user.",
      inputSchema: z.object({
        topic: z.enum(topics).optional()
          .describe("The guide to read. Leave it out for the list of topics."),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    async ({topic}) => {
      try {
        const guide = topicText(topic, context.applicationUrl);
        const notice = await readDesignSystemNotice(context);
        const text = notice === undefined ? guide : `${notice}\n\n${guide}`;
        return {content: [{text, type: "text" as const}]};
      } catch (cause) {
        return failureResult(cause);
      }
    },
  );
}
