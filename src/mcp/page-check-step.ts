import type {PublishedVersion} from "../core/model.js";

const withoutBrowser =
  "Without a browser, do the source check of that topic and tell the user that you did not see the page.";

/**
 * The next step after an agent publishes a page that it wrote. The result of
 * the tool has it, because an agent reads the result at the moment of the step.
 */
const nextSteps = {
  edit:
    `If this edit changes how the page looks or works, look at the changed part once in a browser before you give the link to the user. The topic check of artifact_guide has the steps. ${withoutBrowser} A correction of text only needs no check.`,
  publish:
    `Look at this page in a browser before you give the link to the user: 1280 px and 400 px wide, light and dark theme, and each control. The topic check of artifact_guide has the steps. Correct the defects in one new version, and look again at what you changed. If the same files passed the local test with these settings, open the link once and look at one image only. ${withoutBrowser}`,
};

/** Add the check of the page to the result, if the version opens an HTML page. */
export function withPageCheck<Result extends {readonly version: PublishedVersion["version"]}>(
  result: Result,
  change: keyof typeof nextSteps,
): Result & {readonly nextStep?: string} {
  return /\.html?$/iu.test(result.version.entryPath)
    ? {...result, nextStep: nextSteps[change]}
    : result;
}
