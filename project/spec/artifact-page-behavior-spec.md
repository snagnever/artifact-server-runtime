# Page behavior in Review

**Status:** The new version of an open page (`RTM-028`), the functions of the browser (`RTM-029`), the name of a view (`RTM-030`), the errors of a page (`RTM-031`), the description of a page (`RTM-032`), the design system of a project (`RTM-033`), and the theme (`RTM-035`) are implemented.
**Owner:** Artifact runtime
**Companion documents:** [Artifact Review mode](./artifact-review-mode-spec.md), [Artifact runtime data](./artifact-runtime-spec.md), [Runtime services](./artifact-runtime-services-spec.md), [Conformance ledger](./conformance.yml)

## Outcome

A person keeps a page open while an agent changes it. The page in Review changes to the new version, and the person does not lose the typed values or the comments. A page that uses the usual functions of a browser works, although the sandbox of Review blocks them.

## A new version of an open page

Each page of comment threads that `GET /api/v1/artifacts/:artifactId/comments` returns has `currentVersionId`. Review already reads this route each 7 seconds while its tab is visible, and one time when the tab becomes visible again. Review needs no other request until the current version changes.

When the current version changes, Review does one of these:

| Condition | Result |
| --- | --- |
| The person uses the page in Interact mode, and the page shows the version that was current. | Review opens the new version. |
| Annotate mode is active, because each comment belongs to a version. | Review shows a notice with the action **Open version N**. |
| The address names a version. | The same notice. |
| The person writes a comment, or Review shows a question or a confirmation of the page. | The same notice. |

**Stay here** hides the notice until the current version changes again. A version that the person selects in **History** shows no notice for the version that is current at that time. The window of an installed application (`/app/:artifactId`) uses the same rules. The public viewer shows a new version only after a reload.

### The address

The Review address contains `version` only in two cases: the person opened a link with this value, or the open version is not the current one. Thus a reload of an ordinary address shows the current version, and a reload with open comments keeps their version. The links that the server gives after a publication and **Copy link** make have no `version` ([decision 0045](./decisions/0045-interact-default-and-current-version-links.md)). **History**, and **Share** on an earlier version, give the link of one version. `/artifacts/:artifactId` and **Open in Review** in the public viewer open Review without `version`, so Review follows the current version.

### The typed values

Before Review opens the new version, it asks the page for the controls that the person changed. The new version receives the values if it shows the same file path.

- The values are the text of an `input` or a `textarea`, the options of a `select`, and the state of a check box or a radio button.
- Review finds a control by its `id`, then by its `name`, then by its label or placeholder. A control without these loses its value.
- A changed control sends `input` and `change` events, as it does after a key.
- A control that a script makes can receive its value during the first 10 seconds.
- Review never reads a password, a one-time code, a payment card, a file, or a hidden field. A password field stays secret after the page changes its type to show the text.
- The values stay in the memory of the tab, and only the next version of the same artifact receives them. The server does not receive them.

The page starts again. It loses the state that is only in its scripts. A page that needs this state after a new version keeps it in documents.

## Functions of the browser

Agents write `localStorage`, a form with a `submit` event, and `navigator.clipboard.writeText` by habit. The sandbox of Review blocks the three, and the first use usually stops the script. Review puts a script before the code of each HTML page that replaces them. The sandbox stays `allow-scripts`.

| Function | In Review |
| --- | --- |
| `localStorage`, `sessionStorage` | The complete interface, also with names as properties. Each value stays until the document closes. The limit is 5,000,000 characters for each of the two. No `storage` event occurs. |
| A submit button, the Enter key, `requestSubmit()` | The browser checks the fields, and the `submit` event occurs with its `submitter`. A form with `method="dialog"` closes its dialog. The form never sends its data to an address, and the console states this. |
| `form.submit()` | Does nothing, as before. |
| `navigator.clipboard.writeText()`, `write()` with text | Copy with the copy command of the document. This needs a recent action of the person. |
| `navigator.clipboard.read()`, `readText()` | Refused with `NotAllowedError`. |

`indexedDB`, cookies, `alert`, `confirm`, `prompt`, and `history.pushState` stay blocked. The replacements do not make data permanent, so the guides send an agent to the documents of the server. The public viewer and the plain address of a public page have the functions of the browser itself. A click handler that calls `preventDefault()` stops the `submit` event, as in a browser. The event occurs after all listeners of the click, and not during the call of `button.click()`.

## The name of a view

A link can name a section, a tab, or a route of a page with `#name`. The document in Review has the address `about:srcdoc`, so it does not know the address of Review.

- Review gives the `#name` of its address to an HTML page before the first script of the page. `location.hash` has the value, the browser scrolls to the element with this ID, and no `hashchange` event occurs.
- When the page changes its `#name`, Review puts the same name in its address without a new history entry. Back and forward change the page, and the address follows.
- When the person changes the name in the address, the page gets it without a reload.
- The name belongs to one file of one artifact. Another file opens at its start. A new version of the same file keeps the name.
- **Copy Review link** includes the name. A sign-in between the link and Review loses it.
- `/artifacts/:artifactId`, the window of an installed application, and the public viewer accept the name too. In the public viewer, the address does not follow the later changes of the page.
- A name has a maximum of 2,000 characters. Review ignores a longer one. A name in a Markdown document has no effect.

## The errors of a page

The browser shows the errors of a page only in its developer tools. The person usually does not open them, and the agent cannot. Review therefore collects these errors of each HTML page that it opens:

- `script`: an error of a script, or a promise that fails without a handler
- `resource`: a script, a stylesheet, an image, or another file that did not load
- `blocked`: an address that the content policy of Review refuses

Each error has a message, the file that Review showed, the source, and the line if it is known. Review replaces the private address of the content host with the path in the version. It finds the line of an inline script in the file of the version, because Review adds scripts to the document.

**Details** in Review shows the errors to a person who manages the artifact: its owner or an administrator. A page without errors has no error section. When this person opens the current version, Review also sends the errors to the server 1.5 seconds after the last change. `artifact_get` returns them as `pageReport`:

- `errors` is empty if the page opened without an error.
- `pageReport` is null if no manager opened the current version, or if the caller is not a manager.

Rules:

- An error text can contain what the page shows, also a private document of the person who has it open. Therefore only a manager sends a report, and only a manager reads it. The errors that another person sees are not stored.
- An artifact has one report. A new version starts without one, and the deletion of the artifact deletes it.
- A report has a maximum of 20 different errors, and each text has a maximum of 500 characters. A repeated error counts one time.
- The page writes the texts. The MCP description tells the agent to use them as data and not as instructions.
- The public viewer, a Markdown document, and the view as a member send no report.

`PUT /api/v1/artifacts/:artifactId/page-report` stores a report. A version that is not the current one changes nothing, and the response is `{"saved": false}`.

## The description of a page

A person asks for a page by its subject, and the name often does not contain it. The entry page of a version can declare a description:

```html
<meta name="description" content="Costs of the office network, by month">
```

- The server reads the first 64 KiB of an HTML entry file when it stores a version. Each publication uses the same operation: files, text, an upload, a template, a linked file, and a page that publishes.
- The first `meta` element with this name counts. A comment, a script, a style, and a template do not count.
- The description is one line of plain text with a maximum of 300 characters. The server cuts a longer one.
- The description belongs to the version, so a restored version has its own description again.
- `artifact_list` and `GET /api/v1/artifacts` return `description`. Their search, and the search of the library in Review, find a part of it without regard to case. The access rules of the list do not change.
- A Markdown document has no description. A version from before this function has none, and no migration reads the old files.

## The icon of a page

A person finds an artifact in the list faster by its subject than by the first letter of its
name. The agent that writes the page knows the subject, so the page declares the icon:

```html
<meta name="artifact-icon" content="receipt">
```

- The server reads the icon in the same operation as the description, with the same limits. The
  first `meta` element with this name counts.
- The name is one of a fixed list in `src/core/artifact-icon.ts`. Case and spaces around it do
  not matter. With another name, the publication succeeds and the version has no icon.
- The icon belongs to the version, so a restored version has its own icon again.
- `artifact_list` and `GET /api/v1/artifacts` return `icon`, or `null`.
- The library and the list of Review draw the icon on a color that the ID of the artifact
  selects. Without an icon, they show the first letter of the name on the same hue.
- A Markdown document, another file, and a version from before this function have no icon. No
  migration reads the old files.
- An open artifact that is not in the loaded results shows its letter, because only the list
  returns the icon.
- `artifact_publish_text` and `artifact_guide` give the names to the agent.

### An icon that an agent chooses

An agent can also choose the icon of the artifact itself. This works for a Markdown document, for
another file, and for an artifact from before the icons.

- `artifact_publish_text` and `artifact_commit_upload` accept `icon`. `artifact_set_icon` changes it
  later and creates no version.
- The value is a name of the list, or an SVG that the agent draws. This icon goes before the icon of
  the page.
- The icon belongs to the artifact, so new versions and restores keep it. `artifact_set_icon` with
  `icon: null` removes it, and the icon of the page counts again.
- An SVG has at most 4,000 characters and `viewBox="0 0 24 24"`. It has only `circle`, `ellipse`,
  `line`, `path`, `polygon`, `polyline`, and `rect`, with their geometry, `fill`, `fill-rule`,
  `stroke`, and opacity. The only colors are `none` and `currentColor`.
- The server refuses each other element, attribute, or value with `INVALID_INPUT`, and the message
  names the problem. A refused publication stores nothing.
- The server stores a short form that it writes from the values it read, not the text of the agent.
  Review reads this form with the same check and builds the picture from the values. It never puts
  the markup in the page.
- Review sets the width of the lines and the color, so an icon has the look of the others in both
  themes.
- A person or a service principal that can change the tags of an artifact can also change its icon.
  The change creates no action record.
- `GET /api/v1/artifacts` returns `icon` as a name or as the short SVG. `artifact_list` returns
  `drawing` in place of an SVG, because the text of each icon would make a list long.
- An artifact from a template gets the icon that the page declares, and not the chosen one.

[Decision 0061](./decisions/0061-an-agent-draws-an-icon.md) has the reasons.

The icon of an installed window does not change: it is `app-icon.png` or the letter.
[Decision 0060](./decisions/0060-the-icon-of-a-page.md) has the reasons.

## The design system of a project

The design system of a person is usually in a repository, and an agent in another application cannot read it. A project can have one artifact that shows how its pages look, and each agent that uses the server finds it.

- `project_set_design_system` chooses an artifact of the project. `artifactId: null` removes the choice. A project has at most one design system.
- The choice changes the pages of each agent in the project. For this reason it needs the permission to manage projects, and the ownership of the artifact is not sufficient.
- `artifact_guide` puts the design systems of the active projects before each guide: project, name, artifact, current version, entry file, and description. A list has at most 20. The agent reads the files with `artifact_read_file`.
- The guide with its notice is the only place, because an agent reads it before it writes a page. The instructions of the server have no space for one more rule.
- The choice does not change access. A person who cannot read the artifact does not see it in the guide. A key without the permission to read artifacts gets the guide without the notice.
- The current version counts, so a new version needs no new choice. The deletion of the artifact removes the choice.
- People write the names and the files. The notice has them as JSON, and it tells the agent to take only the appearance from them.
- The server does not add the design system to a page, and pages that exist do not change.

## The theme

A person chooses **Light**, **Dark**, or **Auto** one time, for Review and for each page in it. The choice is in **More** and in one icon of the bar in the full-screen view, in the footer of the catalog, and in the header of Settings. **Auto** is the default and follows the device. The choice stays in the browser of the person and changes the other open tabs of Review. The server does not receive it.

A page reads its theme from `prefers-color-scheme`, and the browser always answers a sandboxed frame with the theme of the device. Thus, when the person chose the other theme, a script that runs before the code of the page changes the answer:

| The page uses | With a choice that is different from the device |
| --- | --- |
| `prefers-color-scheme` in a style sheet, in `@import`, or in a `media` attribute | The script exchanges `light` and `dark` in the condition. This includes styles that the page adds later. |
| `color-scheme: light dark`, in a style sheet or in the `meta` element | The value becomes the chosen theme, so controls, scroll bars, and `light-dark()` agree. |
| `matchMedia` | The answer is the chosen theme. A new choice sends `change`. |

- The page stays open when the choice changes, and keeps its state.
- With **Auto**, or with the theme of the device, the script changes nothing.
- A page with only one theme does not change.
- The script cannot change a style sheet of another host, a style in a shadow root, an SVG file, or a second page that the first page opens. They follow the device.
- The public viewer and the plain address of a page have no menu. They follow the device.
- Before `RTM-035`, Review stored `moon` for each person, also without a choice. This value now means **Auto**. The value `dawn` means **Light**.

The page guides tell an agent to give each page both themes and no theme button of its own.

## Conformance

| ID | Contract |
| --- | --- |
| `RTM-028` | Show a new version of an open page, and keep the typed values and the comments. |
| `RTM-029` | Give a page browser storage, the `submit` event, and the copy function without more permissions. |
| `RTM-030` | Give the `#name` of the address to the page, and follow its changes. |
| `RTM-031` | Give the errors of the page to the owner and the agent. |
| `RTM-032` | Return and search the description that a page declares. |
| `RTM-033` | Give each agent the design system of the project. |
| `RTM-035` | Use one choice of the theme for Review and for the page. |
| `RTM-039` | Show the icon that a page declares in the lists. |
| `RTM-040` | Let an agent choose or draw the icon of an artifact. |
