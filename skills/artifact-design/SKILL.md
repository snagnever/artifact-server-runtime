---
name: artifact-design
description: Design language and practical rules for a web page on Artifact Server, with principles, layouts, a base style sheet, themes, charts, and checks. Use before you write or restyle an HTML page that will be published with Artifact Server, such as a report, a dashboard, a tracker, a poll, or a landing page, and when the user says that a page looks generic or poor. Do not use for the user interface of an application, or for files that are not pages.
---

# Pages for Artifact Server

These guides help you write a page that works in Artifact Server and looks made
for its subject. The MCP tool `artifact_guide` returns the same texts. If you
have both, read them one time only. If you have the tool, call it once without a
topic: it also names the design systems that projects have on the server.

Read only the guides that you need:

| Guide | Read it |
| --- | --- |
| [simple](references/simple.md) | For a small page with one job, such as a shared list, a poll, a sign-up sheet, or a short text. It is sufficient alone: it has a complete example with stored data, the local test, and the publication. |
| [pages](references/pages.md) | Before you write any page. It says what a page can load and what Review blocks. |
| [libraries](references/libraries.md) | Before you use a web font or a JavaScript library. It says how to use Google Fonts, and which hosts and libraries work. |
| [design](references/design.md) | Before you write or restyle any page. It is the design language: two registers, scales, codes and categories, and the character of a page. |
| [layouts](references/layouts.md) | Before you decide the order and the form of the content. It has nine types of page, the states, and the words. |
| [kit](references/kit.md) | Before you write CSS, if the project has no design system. It has the base style sheet that the server delivers, and its use. |
| [themes](references/themes.md) | If the user has no design system and the subject suggests no colors. |
| [charts](references/charts.md) | Before you draw a chart or a dashboard. |
| [diagrams](references/diagrams.md) | Before you draw a flow, a structure, or a sequence. |
| [check](references/check.md) | Before you publish a page with data or capabilities, and for each page before you give its link to the user. |

For a small page, read only `simple`. For a larger page without a design system of
the project, read `pages`, `design`, `layouts`, and `kit`, then `check`. For a small
correction, read none of them.

To publish the page, use the `artifact-server` skill or the MCP tools of
Artifact Server.

## The icon of a page

People find a page in the list by its icon. Declare one in the head, nearest to
the subject of the page and not to its form:

```html
<meta name="artifact-icon" content="receipt">
```

Use one of these names. With another name, the list shows the first letter of the
artifact. If no name fits the subject, draw an icon: send a small SVG as `icon` to
`artifact_publish_text`, `artifact_commit_upload`, or `artifact_set_icon`.

`book-open`, `briefcase`, `bug`, `building`, `calculator`, `calendar`, `camera`, `car`,
`chart-column`, `clock`, `cloud`, `code`, `cpu`, `database`, `dumbbell`, `file-text`,
`film`, `flask-conical`, `gamepad-2`, `gift`, `globe`, `graduation-cap`, `handshake`,
`heart-pulse`, `house`, `leaf`, `lightbulb`, `list-checks`, `mail`, `map`, `megaphone`,
`message-circle`, `music`, `newspaper`, `package`, `palette`, `paw-print`, `plane`,
`presentation`, `receipt`, `rocket`, `scale`, `server`, `shield`, `shopping-cart`,
`target`, `terminal`, `trophy`, `truck`, `users`, `utensils`, `vote`, `wallet`,
`wrench`.

## Order of priority

1. The request of the user.
2. The design system of the project of the user.
3. The design language of these guides, with a character for the subject.

Give each page a light and a dark theme, unless the user asks for only one.

Write the page in the language of the user, unless the user asks for another
language. These guides are in English only for you.

The guides `design`, `themes`, and `check` contain adapted text. See [NOTICE.md](NOTICE.md).
