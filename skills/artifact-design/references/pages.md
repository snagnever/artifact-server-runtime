# Pages: what works in Artifact Server

## Shape of a page

- Publish one complete HTML file, or a directory with `index.html` and its files. Write the doctype, `lang`, a character set, a `viewport` meta element, and a specific `<title>`.
- Put styles and scripts in the HTML, or in files of the same version. Use relative paths such as `css/site.css`.
- `artifact_publish_text` takes text files that you write, up to 1 MiB in one call. Send images, fonts, and other binary files with `artifact_create_upload`.
- Use plain HTML, CSS, and JavaScript if they are sufficient. For a framework or a chart library, build the page first and publish the result.

## What a page can load

| Resource | Rule |
| --- | --- |
| Scripts and styles | Inline, from files of the same version, or from a short list of public hosts, such as jsDelivr and cdnjs. The guide `libraries` has the list. Each other host is blocked. |
| Fonts | Google Fonts works: load its stylesheet and name system fonts after the family. You can also publish a font file with the page and use `@font-face`. |
| Images, video, and audio | Publish the files with the page, or use `data:` and `blob:`. A page with a runtime declaration cannot load them from another host. |
| Requests | `fetch` reads only files of the same version, such as `data.json`. A request to another host is blocked. |

The user sees no message when a resource is blocked. The page only looks wrong.

## What does not work in Review

Review shows the page in a frame without an origin. Do not depend on these functions:

- **`localStorage` and `sessionStorage`.** They keep values only until the page closes, so never tell the person that something is saved. To keep data, use the runtime of the server.
- **`indexedDB` and cookies.** They cause an error that stops the script.
- **`alert`, `confirm`, and `prompt`.** Use `<dialog>` or a message in the page.
- **Sending a form to an address.** The fields are checked and the `submit` event occurs, but the form sends nothing, and `form.submit()` does nothing. Do the work in the `submit` event, and call `preventDefault()`.
- **Links to other sites.** A click opens a new tab. If the artifact has a declaration, Review first shows the complete address, and the person confirms it. Always use `target="_blank"`, because the public viewer needs it. A script cannot open a site without a click. `mailto:` works the same way. `tel:` and `sms:` links do not open, so also show the number as text.
- **`history.pushState`.** Use `#name` links for sections, tabs, and routes. These links work, and the address of Review keeps the name, so a link such as `.../artifacts/ID#costs` opens that view. Read `location.hash` when the page starts and at each `hashchange`.
- **Reading the clipboard.** `navigator.clipboard.writeText` works in a click handler. Reading does not.
- **Camera, microphone, and movement.** Use the `device` capability of the runtime. The location is not available.
- **Reading a canvas after you draw an image file on it.** Use a `data:` image if the page must export the canvas.
- **Downloads.** Use the `downloads` capability of the runtime.

A link to another page of the same version works, but only the first page has the runtime. Keep a page with data in one file.

## Light and dark theme

Give each page both themes, unless the user asks for one. In Review, the person chooses **Light**, **Dark**, or **Auto** (the theme of the device) for Review and for the page.

- Define each color as a variable on `:root`, with `color-scheme: light dark`. Define the variables again in `@media (prefers-color-scheme: dark)`. The guides `kit` and `themes` have both sets.
- Do not add a theme button or a `data-theme` attribute, because Review already has the choice.
- Scripts take the colors from the variables. Draw a canvas again at the `change` event of `matchMedia("(prefers-color-scheme: dark)")`.
- A page with only one theme keeps it in both choices. For such a page, set its background and text colors.

## Shared data

A page can keep votes, answers, tasks, or notes on the server:

1. Call `artifact_capabilities` and read `artifactRuntime.bridge`. It has the complete script interface and its rules.
2. Load `<script src="/.artifactserver/runtime.js"></script>` before your script.
3. Publish the page with the declaration in `runtime`. Keep the default review mode `interact`. For an artifact that exists, use `artifact_set_runtime`.

To show the changes of other people, use `watch`, not a timer.

Design each state: before the person allows the data, while the page loads, without documents, after an error, and for a person who can only read. Never show invented values as if they were stored data. Do not name a variable `document`, for example in a loop over `documents`: it hides the `document` of the browser, and `document.createElement` then fails. Use a name such as `entry`.

## Other functions of the runtime

A declaration of version 2 names each capability that the page uses. Call `artifact_capabilities` for the exact form and the rules. Name only what the page needs, because the person must allow it.

| The page must | Capability |
| --- | --- |
| Show the name of the person or of the author of a document | `profile` |
| Store photos, audio, or other files of the person | `files` |
| Give the person a file, for example a CSV file | `downloads` |
| Take a photo, record audio, write what the person says, or follow the movement | `device` |
| Start a comment on an element, for example from a **Report an error** button | `comments` |
| Open the panels of Review from its own buttons | `interface` |
| Publish a new version of its own text files, for example an edited list | `publish` |
| Show who has the page open, or react immediately to an action in another open page | `presence` |
| Send the request of the person to an agent, for example from a **Fix this row** button | `presence` with `"agent": true` |
| Get an answer of the agent of the person in the page, for example a summary or a category for each row | `questions` |
| Show files of other artifacts of the same project, for example an overview | `projectFiles` |

Each function can fail or be refused. Show a message in the page for each error, and keep the rest of the page usable.

## Review mode

- `interact` is the default: a click operates the page, and **Comment** starts a comment. Use it for each page unless the user asks for the other mode.
- `annotate` starts with comments: a click on the page starts a comment and does not operate the page. Use it only when the user wants comments on a text before all other use.

## Readers

- A new artifact is for signed-in members of the installation. If the readers are other people, tell the user that they cannot open it yet. Make a public link only when the user asks for it.
- Review shows a toolbar over the bottom center of the page. Do not put a fixed control there, and leave some empty space at the end of the page.

## Content

- Give each page a `<meta name="description" content="...">` with one sentence about its subject. `artifact_list` returns and searches it. Also give it a `<meta name="artifact-icon" content="...">`: the guide without a topic has the names.
- Put the text of the page in the HTML. If the page filters or changes a list, a script can write the list from one JSON block. A reviewer can then select it for a comment, and an agent can change it with `artifact_edit_text`.
- Show all content without an animation or a scroll event that must first occur.
- Do not put credentials, private addresses, or personal data in the page. A public contact that the user gives you for the page is permitted. Each person with the link can read its source.
- A new version replaces the page at the same artifact link, also in a page that a person uses now. Keep the `id` and the `name` of each field, because Review uses them to keep what the person typed. Do not publish a second artifact for a correction. Each comment stays with the version that it was made on, so read the comments before you publish.
- The link of a page, `links.artifact`, always opens the current version, so it stays correct after each new version.
