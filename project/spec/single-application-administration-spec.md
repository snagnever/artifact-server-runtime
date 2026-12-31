# Single application administration

Status: implemented

## Decision

Artifact Server ships one web application.

The application has two modes:

- **Review** is the artifact-first workspace at `/review`.
- **Settings** contains project and installation administration under
  `/review/settings`.

Both modes use the same React entry point, session, visual system, components,
and navigation model. Settings pages do not force administration into the
three-pane artifact viewer. The old application bundle and its screens are
removed, not reskinned or retained as a fallback.

The isolated artifact-content frame remains a separate document and origin.
That is a security boundary, not a second application.

## Goals

- Give a local developer or private team one coherent web experience.
- Preserve every supported administrative capability that exists in the old
  application.
- Keep Review focused on artifacts instead of adding a permanent admin rail.
- Make administrative routes direct, refresh-safe, accessible, and governed by
  the same server-side authorization as HTTP, CLI, and MCP.
- Remove legacy frontend code, assets, route handling, and tests once equivalent
  behavior exists in the canonical application.

## Information architecture

| Route | Purpose | Who can use it |
| --- | --- | --- |
| `/review` | Browse, inspect, review, and share artifacts. | Admitted humans and authorized service principals. |
| `/review/settings` | **Overview**: the account in use, and each section that the person can use, with its use in one sentence. | Admitted users. |
| `/review/settings/projects` | List active and archived projects; create a project. | Admitted humans and principals with `project:manage`. |
| `/review/settings/projects/:projectId` | Rename a project, change who can enter it, and archive or unarchive it. Manage its optional Git history. | Each person who enters the project. The server says which controls the person has. |
| `/review/settings/mcp` | **Connect your AI**: show the steps for one AI app. **Advanced** has the exact MCP address, the diagnostic commands, and the agent skill. | Admitted users. |
| `/review/settings/webmcp` | Change the WebMCP preference of this browser. | Admitted users. |
| `/review/settings/help` | Show the keyboard shortcuts, turn single-key shortcuts on and off, and link to the guides and the source code. | Admitted users. |
| `/review/settings/members` | List, admit, and deactivate installation members. A member sees only the owners and admins, whom they can ask. | Installation administrators; each other person with a login for the owners and admins. |
| `/review/settings/api-keys` | Issue, rotate, and revoke scoped API keys; a member lists and rotates only the keys issued to them. | Installation administrators; members signed in through the browser for their own keys. |
| `/review/settings/public-links` | Inventory active public links and make selected links account-required. | Installation administrators. |

`/review/settings` shows **Overview**. Unknown settings
routes show the application's normal not-found state and do not fall back to
Review or another settings page.

## Navigation

Review keeps its current artifact-first layout.

The catalog shows a project picker only when the person can see more than one
project. With one project, the catalog shows the title **Artifacts**, and a person
adds a project in **Settings**, **Projects**.

The project picker adds two quiet actions after the project list:

- **Project settings** opens the selected project's settings route.
- **Manage projects** opens the project list.

They appear only for a person who can manage projects. The existing **New
project** action remains in the picker for each member. **Projects** in the
settings has it too, because Review shows no picker for one project. A member
sees the list there without the project settings.

A compact settings entry in the Review header opens the settings shell. It
does not add a permanent sidebar to Review. Installation-administration links
are shown only to an installation administrator, except that a member signed in
through the browser also sees **API keys** for their own keys and **People** with
the owners and admins. The MCP
connection page is available to every admitted user. Hidden navigation is not
an authorization boundary.

Settings uses a simple page shell with:

- the Artifact Lib mark;
- a **Back to artifacts** action that preserves the last valid Review URL during
  the current browser session;
- a compact settings section navigation;
- one page title and one primary action at most.

On a narrow viewport, settings navigation becomes a disclosure or menu above
the page. It must not create horizontal overflow or compress a data table below
its usable width; tables may scroll inside their own region.

### Technical items and repeated controls

Most people who open Review read, comment on, and share a page. Review shows them
the controls for that work, and keeps the technical items one step away on the
same screen:

- **Details** shows the owner, the creation time, who can open the artifact, the
  versions under **History**, the files under **Files**, the folder and the pin, the
  statistics, the permissions of the page, a linked source, page errors when there are
  some, and the deletion. **Advanced** holds the comparison of versions, the activity,
  the entry file, the routing, the default mode, the tags, **View as member**, and the
  identifiers.
- The catalog filter shows the sort order, the folder, and the pinned artifacts.
  **Advanced** holds the comment filter and the tag filter. It opens by itself
  while one of these filters is active.

**Advanced** is closed at first. The browser stores the last choice, and the
choice applies to these two screens. A browser that refuses storage keeps
**Advanced** usable. **Advanced** in Share has its own state and starts closed.

Review does not show the same control twice in one view. The preview has no
footer: a **More** menu in the header holds the download, the files, the artifact
without the bar, and the reload of comments. The keys J and K go to the next and
the previous artifact. The version number is in the header only for a past version, and
it opens **History**. **Files**
and **View files** are absent when a version has one file and that file is open.

These items never move into **Advanced**: who can open an artifact, a permission
that a page asks for, the notice about a different version, and the deletion.

The catalog reads its loaded pages again every 15 seconds while it is visible, and
at once when the person returns to the tab or opens the catalog. This read keeps
the selected artifact, the scroll position, the search, and the filters. It shows
no loading state, and a failed read leaves the list in place.

[Decision 0048](decisions/0048-technical-items-in-advanced.md) records the reasons.

### Plain words

Review uses words that a person knows without a guide to Artifact Server:

- The question of a page has one line, with an icon, for each permission. A line
  says what the page can do, who else can read it, and what the person confirms
  each time. **See details** shows the complete rules: each collection by its
  name, who can read it, and who can change it. The email address keeps its own
  answer in the question.
- **Page permission** in **Details** shows the answer of the person. **See and
  change** shows the complete rules and changes the answer.
- **Use this version** in **History** makes a version the current one. The
  confirmation says which version each person will see.
- The account of the local API token has the name **AI agent of this server**. Its ID
  stays in the details of each activity.
- The options (⋯) of a comment send that comment to an agent. The button above the
  list sends all open comments. The comment filter has **Sent** only after a send,
  or when the sent comments could not be read.

[Decision 0049](decisions/0049-short-permission-question.md) records the reasons.

### Connection and help

**Settings** has this order: **Overview**, **Connect your AI**, **People**,
**Shared links**, **Appearance**, **Statistics**, **Projects**, and **Help**. A group with the name **Advanced** has **API keys** and
**WebMCP**. A person sees only the sections that the person can use.

**Connect your AI** asks which app the person uses: Claude Desktop, Claude Code,
Codex, OpenCode, Cursor, or VS Code. It shows only the steps of that app, and the
last step is a message that tests the connection. On the computer of the server,
the steps use the local commands. At each other address, the steps use the address
of the server and the sign-in of the app, and a note says when the app needs an API
key. There, Claude Desktop has the name **Claude**, because one connector operates in
each Claude app, and the list also has ChatGPT.

At a different address, the connection has a name that comes from the address, such as
`artifact-lib-acme`. One app can thus use two servers or two workspaces. Claude, Cursor,
and VS Code get a link with the name and the address. Claude Code gets one command that
installs the connection and the skill: it reads `/marketplace.json`, which has the
public address of the server and needs no session. An app that runs commands also gets a
text with which the person asks the app to connect itself. No link, command, or text
contains a key.

The server records which AI apps used MCP with the account of a person: the name that
the app gives itself, the first connection, and the last connection, exact to five
minutes. It records no request and no content. The local bridge gives the name of the
app behind it. The key of a service counts for the person who issued it, and the token
of a local server counts for its owner. The server keeps at most 20 apps for a person,
and it ignores the commands of this product. **Connect your AI** shows the apps of the
person, and it shows a new one without a reload. `GET /api/v1/ai-connections` gives only
the apps of the caller. A failure to record stops no request of an app.

The catalog footer has the mode and **Settings**. The mark of Artifact Lib above
the catalog closes the open artifact and shows the list, without a reload. **Back**
opens the artifact again. The page that the mark opened before had links to the
original project; **Help** has the links to this project and to the original one.

**Comments** has no control for the connection. When there is an open comment and no
connected AI, a link below the comments opens **Connect your AI**.

[Decision 0050](decisions/0050-connect-your-ai-by-app.md),
[decision 0080](decisions/0080-connection-name-from-the-address.md), and
[decision 0081](decisions/0081-connected-ai-apps.md) record the reasons.

### First steps

`/review/start` has the first steps of a person. One side connects an AI: it has a button
for each app, which opens the steps of **Connect your AI** in a dialog. The other side
opens an example artifact and a comparison with Claude Artifacts. After the first
connection, the page shows three requests that the person copies to the AI.

The page opens in place of the library when the library is empty and no AI used the
account of the person. **Go to the library** ends this for the person in this browser.
**First steps** in the library and in **Help** opens the page at each other time. While no
AI used the account, the library also has a call to connect one, and the person can close
it.

The first click on the example publishes a usual artifact with the tag
`artifact-lib-example`, in the language of the person and in their first project. Only the
person can see it. A later click opens the same artifact, also after a publication that
stopped before the saved data was ready. The example asks the usual question before it
saves data. Its demonstrations write nothing, and the page says so.

A page opens the two dialogs with `interface.open("connect")` and
`interface.open("compare")`. These names are not in `hide`, because they have no button on
the page.

[Decision 0082](decisions/0082-first-steps-and-example.md) records the reasons.

### The account and the person without access

In an installation for a team, the header has a button with the initials of the
person. It opens the name, the email, the role, and **Sign out**. **Overview** in
**Settings** shows the same account. A local server without accounts has neither.
In the [hosted service](./workspace-spec.md#many-workspaces-in-one-process), both also show the workspace and a
link to all workspaces. The header shows the name of the workspace also to a person
with one workspace. With two or more, the name opens the menu of workspaces.

Each member finds the owners and admins in **Settings**, **People**, with their names
and emails, because only they add people. Owners come first, then admins, the oldest
member first. The complete list of people stays with the administrators.

A person without a session sees one of four screens, each with **Sign in**:

| Situation | Title |
| --- | --- |
| The person opened a link of an artifact | **This page is only for invited people** |
| The person signed out in this tab | **You signed out** |
| The server ended the session that this tab used | **Your session ended** |
| Each other visit | **Sign in to continue** |

The screen of a link tells the person to ask who sent the link, and shows the address
of the server. It is the same for each link, so it does not tell if the page exists.

| Method | Route | Access |
| --- | --- | --- |
| `GET` | `/api/v1/membership` | A person with a login, for their own name, email, and role |
| `GET` | `/api/v1/administrators` | A person with a login; active owners and admins only |

A key gets `403` from both.

### Names in the interface

- **Artifact Lib** is the only name of the product in the interface. "Review" and
  "Settings" name the two modes in this specification and in the code. Texts for an
  agent keep `artifact-server`, because the MCP server has that name.
- The first project has the name **Default**, or **General** in the workspace service.
  The interface translates this name until a person renames the project. The APIs and
  the tools of an agent give the stored name.
- The pages that the server makes, such as the sign-in of the account host and an
  invitation, have the logo of Artifact Lib.

[Decision 0075](decisions/0075-account-people-and-first-page-of-settings.md) records the
reasons.

### Open source licenses

**Help** has a link to **Open source licenses**, at `/review/settings/licenses`. The
screen starts with the original project: its name, a link, its copyright, and its two
licenses. Then it lists the libraries and the fonts that a browser receives, each with
its version, the short name of its license, and the complete text. Each person who can
open Settings can open this screen. The texts of the licenses stay in English.

Each build of the web application writes the list from the packages that it puts in the
files, so nobody maintains it by hand. A package without a license name or a license
file stops the build. `/licenses.txt` has the same texts without a session, because a
person who opens a public link also receives the code. The first line of each script
names that address.

[Decision 0057](decisions/0057-open-source-licenses-in-help.md) records the reasons.

### Language of the interface

The texts of Review, Settings, and the public viewer exist in English, Spanish, and
Brazilian Portuguese. The page that a refused sign-in shows has the same languages.

- **Auto** is the first choice. It uses the first language of the browser that the
  interface has. If the interface has none of them, it uses English.
- **Language** in the header of **Settings** has **Auto**, **English**,
  **Español**, and **Português**. The change is immediate. The choice stays in the
  storage of the browser and applies to its other tabs. It does not change the
  account of the person.
- Dates and numbers use the region of the browser when that region has the language
  of the texts.
- The browser loads the file of a language only when the person uses it. If the
  file does not load, the texts stay in the language that they have.
- An explanation of the server has a translation for its exact text or for its error
  code. An explanation without a translation stays in English.

These texts stay in English: the MCP tools and their guides, the WebMCP tools, the
prompt that a person copies for an agent, the page errors that an agent reads, the
command line, and the content of each artifact.

[Decision 0054](decisions/0054-language-of-the-interface.md) records the reasons.

### Motion

Review moves what appears after an action or a change of the page: menus, dialogs,
notices, the content of an inspector tab, **Advanced**, the page of an artifact, and a
drawer on a narrow screen. Each motion ends in 220 milliseconds or less, except the
motion of the mark, which has its own limits below. It changes the opacity, the
position, or the background color of a catalog row, and no size in each frame.

When the panel of comments opens in full screen on a wide window, it slides over the page. The page gets its
new width one time, when the comments cover the area that it leaves. The comments stay
visible until they are outside the window.

The text about a load appears after 200 milliseconds, so a fast load does not show it.

A drawer that is open when Review starts does not move, because the person can use it at
once. A drawer that the person closes takes no input and no focus while it leaves. The focus
returns at once to the control that opened it. A drawer that the person opens again
during that time stays open.

When the device asks for less motion, nothing moves, and each control has the same
result.

The reasons are in [decision 0055](./decisions/0055-short-motion-in-review.md).

#### Comments and tabs that change

A comment leaves the list when a person or an agent resolves it or sends it. It fades, and
the other comments slide to their new places. The list gets its new layout one time. The
comment that leaves takes no input, and the focus goes to the next comment at once. A
comment that comes to a list with comments fades in, and the notice about a resolved
comment slides the comments down. A first load, another filter, and another version show
the list without motion.

The mark of the open tab slides from the last tab, under the names of the tabs.

The reasons are in [decision 0063](./decisions/0063-lists-and-tabs-show-the-change.md).

#### The mark on the bar

In full screen, the mark of the product is the first control of the bar. A click on it
leads to all artifacts. In the window of an
installed artifact, the mark is only a picture, because that window does not lead to
the list.

The mark has a longer motion than the rest of Review:

- The first time that the bar appears after a load, the mark falls closed on the bar,
  opens like a book, and the bar opens from the mark. This entry ends in less than
  1 second. When the bar returns later, only the mark opens again.
- When the **More** menu opens, the mark goes to the top edge of the menu in 440
  milliseconds, and a pale shape stays in the bar. The mark returns in 300 milliseconds.

The keyboard can use the bar during the entry. The button that shows the hidden bar has
the mark. On a narrow screen with open comments, the bar is a row under the comments and
has no mark, because the mark would cover them. A screen of 288 pixels or less has space
for the buttons only.

The reasons are in [decision 0056](./decisions/0056-the-mark-on-the-bar.md).

### The look of Review

Review and Settings have one ground, a warm white or a warm dark gray, and the lists,
the header, and the comments are on it without lines between them. Violet, the color of
the mark, is for the main button, for what is selected, and for links. The text uses
Figtree, the font of the name in the logo.

The icons are thin lines from one family, Lucide. The icon of a control moves one time
when the pointer comes to the control, and again on a click, for 420 milliseconds or
less. An icon that only gives information does not move, and nothing moves when the device
asks for less motion.

The catalog has one row for each artifact, and the rows are under **Today**,
**Yesterday**, **Last 7 days**, and then each month. The periods use the time zone of the
device. When the list is in the order of the comments, it has no periods, and each row
shows its date.

An artifact has one of three levels. The product uses the same name and the same icon for
a level in each place:

| Level | Icon | Who can open it |
| --- | --- | --- |
| Only me | Lock | The owner and the administrators. For another person than the owner, the name is **Only the owner**. The local agent is not a person, so an administrator sees **Only me** on its artifacts |
| Project | People | Each person who enters the project |
| Public | Globe | Anyone with the link |

Each new artifact starts as **Project**, so a row of the catalog without an icon has that
level. The accessible name of each row, the bar, the header, **Share**, and **Details**
always have the name of the level. In **Shared links**, an administrator closes a link, and the
artifact goes back to **Project**.

The reasons are in [decision 0058](./decisions/0058-the-look-of-review.md).

### The layout of Review

Review has three screens:

1. **The library** fills the window when no artifact is open. Each artifact has one row,
   with its picture, its name in large letters, and its date. The picture is the
   [icon that the agent chose or that the page declares](./artifact-page-behavior-spec.md#the-icon-of-a-page), or
   the first letter of the name, on a color that the ID selects. From a width of 1,000 pixels, the page of the artifact under the pointer or
   the focus shows beside the list. That page takes no input, and it gets no data and no
   permission. A page that waits for its data shows its text for loading, and not an error. The library opens no artifact by itself.
2. **The page** fills the window when a person opens an artifact. The bar has the mark,
   the name, the icon of the level, the comments, **Share**, and **More**. It
   is 46 pixels high, and it is the only thing over the page.
3. **The frame** has the list on the left, the page in the center, and one panel on the
   right. **Details** in **More** and the panel button in the
   [list of comments](#existing-comments-in-full-screen) open it. In the window of an
   installed artifact, and on a screen of 1,180 pixels or less, the panel of comments
   opens over the page. [A new comment](#a-new-comment-in-full-screen) and an existing
   comment open a card and not the frame.

The library and the list of the frame have the same search, filter, and choice of the
picture: **Icons** or **Thumbnails**. A thumbnail is the page itself in a small size. It
loads when its row comes into view, with the same limits as the page beside the library.
A file that is not a page or an image keeps its icon or its letter. The browser stores the choice,
and **Icons** is the first choice.

In the frame, a person can drag the edge of the list and of the panel, and can hide each
of them. **Full screen** returns to the page.

The panel has three tabs in this order:

| Tab | Content |
| --- | --- |
| **Comments** | The discussion of the version |
| **Data** | The shared documents of the page. The tab is absent when the page keeps none, and for a person who cannot read them. |
| **Details** | The artifact, and under it **History** and **Files** |

In a panel of 312 pixels or less, only the open tab shows its name, and the other tabs
show an icon. The accessible name of a tab does not change. The panel starts with 320
pixels, and its smallest width is 240 pixels.

**Version history** in **More** and the number of a past version go directly to
**History**. **View files** goes directly to **Files**.

The reasons are in [decision 0059](./decisions/0059-the-page-fills-the-window.md).

#### The search, the folders, and the selection

The search finds artifacts of the open project. When it finds none, the text names the
project. A person with more than one project has the button **Search in all projects**,
also after the last result. It keeps the text and the filters, except the folder, because a
folder belongs to one project. The results of each other project come under its name, after
those of the open project. Archived projects are last, and their title says that they are
archived. A project shows its first 25 results, and a button continues the search in that
project. When a project does not answer, the list says so and offers **Try again**. The
wider search ends when the person clears the text. Back from a result, and
**All artifacts**, return to the search in the project where it started.

Without a search or a filter, the list shows the folders of the project before its
artifacts, also the empty ones, with the number of artifacts that the person can read. It
shows eight folders, and a button shows the rest. A click opens the folder in the list, and
Back returns to all artifacts. The address does not change. The library also has **Manage
folders** beside the title, and each row has the name of its folder after the date.

**Select artifacts** at the end of the library changes each row to a check box. A click then
selects the row and opens nothing. The selection stays while the person searches or changes
a filter. **Move to a folder** puts the selected artifacts in a folder, in a new folder, or
in no folder, and a message leads to the folder. An artifact that the server refuses stays
selected, and the message has its name. **Cancel** and **Escape** end the selection. A
person who cannot change the artifacts, and an archived project, have no selection.

A row shows a name in up to three lines. The search field has one button that clears it.
The window of **Manage folders** keeps its top in place when a folder is added, so no
**Delete** comes under **Create**.

The reasons are in
[decision 0074](./decisions/0074-search-of-all-projects-and-folders-in-the-list.md).

#### The name and the access in the bar

A click on the name of the open artifact changes it to a field in the same place, in the
bar and in the header. **Enter**, or a click at another place, saves the new name.
**Escape** and an empty field keep the old name. When the server refuses the name, the
field stays open with the text and shows the reason. A person who cannot change the
artifact sees the name without the field. A new name creates no version, changes no link,
and adds no item to the activity. The HTTP call is
`PUT /api/v1/artifacts/:artifactId/name` with `{"name": "…"}`.

The icon of the level is a button next to the name. It opens **Share** beside the icon,
with the focus on **Who can open it**. It has the same rules as **Share**. The bar of a
narrow screen has no name, and it keeps the icon. When a page hides the people panel, the
icon stays and is not a button.

The bar shows the number of open comments only when it is not zero. A bar without
**Comment**, for example for an image, keeps the button **Comments** without a number.

The answer to the permission question of a page is only in **Details**.

The reasons are in [decision 0067](./decisions/0067-the-bar-changes-the-name-and-the-access.md).

#### The actions of an artifact in the menu

**More** (⋯), in the bar and in the header, has the actions of the artifact:

- **Rename** opens a dialog with the name. The bar of a phone has no name, so this is the
  only control there. A name that the server refuses stays in the dialog with the reason.
- **Page data** opens the tab **Data**. The item is present for a person who can read the
  data of a page that declares a list, also when the list is empty.
- **Delete artifact** is the last item. It asks the same question as the control in
  **Details**. After the deletion, the library shows a message with the name.

A person who cannot change the artifact has no **Rename** and no **Delete artifact**. An
installed artifact has no **Page data** and no **Delete artifact**, because its window has
no panel and no library.

#### Clear results of sharing and of versions

**Share** says who can use the link before and after the save:

- The link of a local server has a loopback address. **Share** says that the link opens
  only on this computer, for **Project** and **Public**. It also says how to send the file.
- After a copy, **Link copied** stays until the next choice or until **Share** closes.
- **Only me** takes the access from the local agent, also when that agent created the
  artifact. **Share** says that the AI cannot open or change the page.

**Use this version** in **History** also opens that version. **History** marks the version
that the person sees with **You are viewing** and the current version with **Everyone sees
this one**. An artifact with **Only me** has the mark **current**, because no other person
sees it.

The reasons are in [decision 0077](./decisions/0077-results-of-the-usability-test.md).

#### Share of a page with data

A page can keep data in collections, and each collection says who can read it. A person who
opens the public link without an account sees only the collections with the read access
`public`, and changes nothing. When the person selects the public link, Share says this
before the save, with one text for each case: all of the data, a part of it, or none.
Share only informs. The declaration of the page decides, and Share does not change it.
Without an answer about the data, Share says nothing about it and saves as usual.

#### A new comment in full screen

On a window wider than 68 rem, a new comment opens a small card over the page. The list
and the panel stay closed, and the page keeps its size and its scroll. The card has the
targets, the text, **Post comment**, **Cancel**, and **Discard** when it has text.

The card is below the selected part of the page, or above it, or at its side, where it has
room. It goes with that part when the person scrolls. The card is above the bar for a
comment on the complete version, for a part that leaves no room at its sides, and after a
change of the window size. It always stays inside the window, also when the page reports a
false place.

The card closes after the person posts, cancels, or discards the comment, and the page
continues in full screen. When the server refuses the comment, the card shows the reason
and keeps the text and the targets.

On a screen of 68 rem or less, the same editor is a sheet at the bottom of the page. The
sheet and the panel continue with the text of the card when the person rotates a tablet,
opens the comments, or leaves full screen.

The reasons are in [decision 0064](./decisions/0064-a-card-for-a-new-comment.md).

#### Existing comments in full screen

On a window wider than 68 rem, a click on the mark of a comment opens a card beside the
mark. The card has the author, the text, the replies, **Reply**, and **Resolve**. The list
and the panel stay closed, and the page keeps its size. The card goes with the mark when
the person scrolls or changes the window. It is above the bar when the mark is not
visible, and for a comment on the complete version. It always stays inside the window,
also when the page reports a false place.

After **Resolve**, the card stays in its place with **Reopen** until the person closes it.
When the server refuses a change, the card shows the reason.

The number of comments in the bar, and the key **]**, open a small list above the bar with
the open comments, in the order of the marks. A row scrolls the page to its comment, opens
its file when necessary, and opens its card. The list also has **Add a comment**, for a
comment on the complete version, and a button that opens the panel. The panel has the
filter, the resolved and the sent comments, and the send to an agent.
`interface.open("comments")` of a page opens this list too.

One card is open at a time. A reply or a new comment that the person did not post stays as
a draft. **Escape** closes the card.

On a screen of 68 rem or less, the mark and the number open the sheet with the discussion.
The sheet and the panel continue with the same comment and the same reply when the person
rotates a tablet or leaves full screen.

The reasons are in [decision 0066](./decisions/0066-small-cards-for-existing-comments.md).

### Browser tab title

Review names its browser tab after what it shows, so a reviewer with several
Review tabs open can tell them apart:

- with an artifact open: `<artifact name> · <project name> — Artifact Lib`;
- with a project and no artifact open: `<project name> — Artifact Lib`;
- with no known project: `Artifact Lib`.

A part that is not known yet is left out. Names are shown as plain text. The
artifact's own document title, set from inside the isolated Review frame, never
changes the tab title. Leaving Review restores the previous title.

## Project settings

### Project list

The page lists the active projects, and the archived projects in a separate
list. A search finds a project by a part of its name. Each row shows the project
name, a lock on a closed project, and who can enter. It opens the project settings
route, and that project in Review. The stable ID is on the settings page of the
project.

Creating a project uses the existing name contract and asks who can enter. A new
closed project opens its settings page, where its creator adds people. A new open
project opens in Review. Failure leaves the entered name in place and
shows the server error beside the action.

### One project

The page supports these existing operations:

- rename the project without changing its ID;
- close it after a confirmation that shows the number of its public links, and
  open it;
- add a person to a closed project, remove a person, and leave it;
- archive it after confirmation;
- unarchive it;
- read its optional Git-history state;
- request a Git-history estimate before enabling it;
- enable Git history only after the user confirms that estimate;
- disable Git history without deleting primary or remote data.

Archiving explains that new artifacts and versions stop while existing reads,
links, and immutable history remain. The current project in Review may stay
selected after archive, but creation and publication affordances must reflect
the archived state.

Git history is absent when no provider is configured. When a provider is
configured but unavailable, the page shows its safe capability state and does
not offer enablement. The UI must not expose credentials, provider coordinates,
queue internals, or raw provider errors.

The [workspace spec](./workspace-spec.md#who-changes-a-project) says who uses each
of them. Git history stays with administrators, owners, and keys with
`project:manage`. A project has no roles.

## Installation settings

### Members

This page uses the product's closed admission model. It does not claim to send
an invitation email.

An administrator can:

- list active and inactive members, and see who has not signed in yet;
- admit a person by display name, verified-provider email, and role;
- deactivate an active member after confirmation.

The server continues to prevent self-deactivation, deactivation of the last
active owner, and local-owner deactivation. Only an owner changes the role or
the access of an owner, and the page shows an admin no control for them. See
the [roles of a workspace](./workspace-spec.md#roles). Durable
artifacts, comments, actions, and attribution remain after deactivation.

Role editing and member deletion are out of scope.

When a generic OIDC installation configures issuer group roles, the identity
provider's groups decide admission, role, and reactivation
([0034](decisions/0034-oidc-group-roles-and-directory-sync.md)). The member
list then reports `membershipSource: "issuer-groups"`, the page says so, and
admission, role changes, and reactivation are refused and hidden. Renaming and
deactivation stay available.

### API keys

An administrator can:

- list keys with name, prefix, owner, capabilities, expiration, and status;
- issue a key for an active member or service principal with one or more
  explicit capabilities and a required future expiration;
- rotate an active key;
- revoke an active key after confirmation.

A member who is not an administrator sees the same page with only the keys
issued to them. They can rotate one of their own active keys, with the same
result as an administrator's rotation: a new secret shown once, the old key
revoked at once, and the name, owner, capabilities, expiration, and original
authorizer kept. They cannot issue or revoke keys, and they never see service
keys or another member's keys; rotating one answers as if the key did not
exist. When they have no keys, the page says that an administrator issues
keys.

Self-rotation requires the member's interactive browser session. A request
authenticated by an API key, including the key being rotated, or by any other
bearer token cannot list or rotate keys as that member, so a leaked key cannot
replace itself and lock its owner out. The service re-reads the member before
it lists or rotates, so a member deactivated on another replica is refused even
while this process still trusts their cached session.

The complete secret is displayed once after issue or rotation. Closing that
dialog discards the secret from frontend state. The interface never offers to
reveal an existing secret.

### Shared links

An administrator can page through active public-link artifacts across all
projects, open their public and Review destinations, select up to the existing
server limit, and make the selection account-required.

The confirmation states that future origin access stops but downloaded or
externally cached copies cannot be recalled. Partial success remains visible;
failed stale items can be refreshed and retried without rolling back successful
items.

Public-link creation stays with an artifact's Share surface. This page is an
installation-wide inventory and shutdown surface only.

### Statistics

The server counts how much each artifact is used:

| Number | Meaning |
| --- | --- |
| **Views** | How many times a member opened the artifact in Review. |
| **People** | How many different members opened it. |
| **Reuses** | How many artifacts another person made from it as a template. A deleted artifact does not count. |
| **Public link views** | How many times a browser opened the public link. |

Rules for the count:

- The visits of the owner do not count. An artifact that the local API token
  publishes belongs to the person who owns the local server, so the visits of this
  person do not count.
- Review sends a view one second after a person opens an artifact. A different
  version or tab of the same artifact is not a new view.
- Only a browser session gives a view. An API key and an agent do not.
- The public link counts a page that a browser opens for a person. It does not count
  a `HEAD` request, a preview by another program, a prefetch, or a frame.
- For the public link, the server stores only the total. It stores no address, cookie,
  browser name, or time.
- A failed count never stops the page.
- The deletion of an artifact deletes its numbers.

The owner and the administrators see the numbers in **Details**, with the names of the
100 members who opened the artifact last. Another member does not get the numbers.
This member reads that the owner can see the visit. `artifact_get` returns the numbers
in `statistics`, without names, and `null` to a caller that does not manage the
artifact.

**Statistics** in **Settings** is for administrators. It lists the used artifacts of
all projects, with the most viewed first and a maximum of 5,000, and downloads the
list as CSV. The list has no names of people.

**Owners see who opened their artifacts** is on at first. When an administrator turns
it off, no person sees the names, and the numbers continue.

| Method | Route | Access |
| --- | --- | --- |
| `POST` | `/api/v1/artifacts/:artifactId/views` | A person who can read the artifact |
| `GET` | `/api/v1/artifacts/:artifactId/statistics` | A person who can read the artifact |
| `GET`, `PUT` | `/api/v1/administration/statistics` | An administrator |

[Decision 0053](decisions/0053-statistics-of-artifacts.md) records the reasons.

### Appearance

**Appearance** in **Settings** is for administrators. It decides how the screens look for
each member of the installation, or of the workspace. In the
[hosted service](./workspace-spec.md#many-workspaces-in-one-process), one workspace does not change another one.

An administrator can choose three things:

- **Theme.** A theme sets the colors, the letters, and the shape. The themes are
  Terracotta, Original, Graphite, Tide, Forest, Editorial, Terminal, and High contrast.
- **Brand color.** One color that replaces the color of the main button, of a selected
  item, and of a link.
- **Logo.** An image that replaces the mark of Artifact Lib, one for light and one for
  dark. With one image only, both modes use it.

Light and dark are not themes. They are the **Mode**, and each person chooses it in
**More**, in the footer of the catalog, or in **Settings**. Each theme has both modes.

Rules:

- A theme and a color are first visible only in the tab of the administrator. **Save for
  all members** changes them for each member. A logo changes for all members immediately.
- The main button keeps the brand color, with black or white text. If neither one is
  readable, the color becomes darker or lighter. A link and a selected item get the
  nearest color with a contrast of 4.5 on each background of the theme, and of 7 in High
  contrast.
- A logo is an SVG, PNG, JPEG, or WebP image of 256 KiB or less. The browser makes a
  larger picture smaller before it sends it. The server refuses an SVG file with a
  script, an event, or an external reference, and sends each logo with a policy that
  runs nothing.
- A wide logo has a name in it, so the name Artifact Lib is not beside it. The mark on
  the full-screen bar is square, so a wide logo does not replace it.
- A sample shows the full-screen bar in light and in dark with the look that the
  administrator tries and with the saved logo.
- The artifacts and their public pages do not change. **Help** keeps the name and the
  licenses of Artifact Lib.

The operator of the server chooses the look that applies where nobody chose one:

| Variable | Value |
| --- | --- |
| `ARTIFACT_SERVER_THEME` | `terracotta`, `original`, `graphite`, `tide`, `forest`, `editorial`, `terminal`, or `contrast`. The default is `terracotta`. |
| `ARTIFACT_SERVER_THEME_COLOR` | A brand color such as `#1a7f5a`. The default is the color of the theme. |

A theme that an administrator chose does not get the color of the operator. In the
workspace service, the pages of the account host have the look of the operator.

The screen before the login has the look too, so its read needs no login. The browser
keeps the last look, and the next visit starts with it.

| Method | Route | Access |
| --- | --- | --- |
| `GET` | `/api/v1/appearance` | Everyone |
| `PUT` | `/api/v1/appearance` | An administrator |
| `GET` | `/api/v1/appearance/logos/:mode` | Everyone |
| `PUT`, `DELETE` | `/api/v1/appearance/logos/:mode` | An administrator |

[Decision 0070](decisions/0070-themes-brand-color-and-logo.md) records the reasons.

## Shared interaction contract

Every settings page must provide:

- a stable URL that survives refresh and browser history;
- an explicit loading state that does not erase already loaded data;
- a useful empty state;
- an inline failure with a bounded retry;
- disabled or progress-labelled controls while one mutation is pending;
- confirmation for destructive or access-reducing changes;
- a success result visible without relying on color alone;
- focus placement and announcements suitable for keyboard and screen-reader
  use;
- server error text translated into product language without hiding request IDs
  needed for support.

Authorization is always enforced by product services. A direct request by a
non-administrator to installation settings fails with the normal forbidden
state. The application does not redirect that user to a misleading empty page.
Service principals may use project settings only with `project:manage`; they do
not receive installation-administration access through that capability.

## Route migration

The server stops serving the old application. These compatibility redirects
remain so bookmarks do not strand users:

| Old route | Redirect |
| --- | --- |
| `/?...` | `/review?...` |
| `/workbench?...` | `/review?...` |
| `/projects` | `/review/settings/projects` |
| `/projects/:projectId/artifacts` | `/review?project=:projectId` |
| `/projects/:projectId/artifacts/:artifactId` | `/review?project=:projectId&artifact=:artifactId` |
| `/projects/:projectId/artifacts/:artifactId/versions/:versionId/review` | `/review?project=:projectId&artifact=:artifactId&version=:versionId&view=focus` |
| `/administration/members` | `/review/settings/members` |
| `/administration/api-keys` | `/review/settings/api-keys` |
| `/administration/public-links` | `/review/settings/public-links` |

Redirects preserve a valid encoded identity and query context. They never
resolve an identifier by reading catalog pagination and never substitute a
different project, artifact, or version. `/workbench` remains a route alias
only; the name does not remain in visible product copy.

## Legacy capability parity

The old application also remains the only browser surface for several
non-administrative product operations. They cannot disappear as a side effect
of deleting the bundle.

The canonical application receives the smallest coherent version of each:

| Existing operation | Canonical home |
| --- | --- |
| Compare two immutable versions. | A **Compare** action in History, under **Advanced**, opens comparison results in the inspector. |
| Read immutable action history. | An **Activity** section in History, under **Advanced**, with bounded pagination. |
| Tombstone an artifact. | A secondary destructive action in Details with typed-name confirmation. |
| Read linked-source freshness and capture changed bytes. | A **Linked source** section in Details with **Capture now** when drifted. |
| Open the local linked artifact's live view. | A capability-gated **Open live view** action in the same Linked source section. |
| Send comment threads to connected agents and see presence. | Existing dispatch and presence controls integrated into Comments without changing the comment contract. |

These moves reuse existing API client calls and shared components. They do not
create new backend operations or new top-level routes. Unsupported deployment
capabilities remain absent, not disabled-looking promises.

If a product operation is intentionally retired instead, its product and
conformance contracts must be changed explicitly before the legacy screen is
deleted. Removing a screen is not, by itself, a decision to remove the product
behavior.

## Removal scope

The implementation removes:

- the legacy Vite `index.html` entry and `src/main.tsx` application entry;
- the legacy router and shell in `src/app.tsx`;
- legacy project, artifact list, artifact detail, Review, member, API-key, and
  public-link screens after equivalent canonical coverage lands;
- CSS and components used only by those screens;
- HTTP behavior that serves the legacy document;
- browser captures and tests whose only purpose is the old interface.

The implementation retains:

- the API client schemas and operations needed by the new settings routes;
- product services, HTTP APIs, CLI, MCP, and audit behavior;
- shared UI primitives that the canonical application uses;
- `review-frame.html` and the separate-origin content protocol;
- compatibility redirect tests.

The production build has exactly two HTML documents: the Artifact Server
application and the isolated Review frame.

## Delivery order

1. Add the shared settings route parser and shell to the canonical application.
2. Move project list and project settings behavior, then add picker navigation.
3. Move Members, API keys, and Public links without changing their backend
   contracts.
4. Move the remaining supported browser operations through the parity table,
   reusing their existing components and contracts.
5. Replace old HTTP routes with compatibility redirects.
6. Move browser proof to the canonical routes.
7. Delete the legacy entry, screens, styles, dead components, and build input.
8. Run the complete iteration gate and confirm that no production asset or
   visible copy refers to the legacy application or Workbench.

The migration may land in small commits, but a release must not ship with both
applications.

## Engineering assessment

This is a medium-to-large frontend migration with low backend risk. The API and
product operations already exist. Most work is route composition, moving UI
behavior, preserving authorization and recovery states, replacing browser
proof, and then deleting more code than the migration adds.

The parity step is the largest slice because the initial administration-only
inventory was incomplete. The settings shell itself should stay small and
should not introduce a routing framework, global state library, or new service
abstraction unless the current application proves unable to express the routes.

## Non-goals

- A dashboard, admin home, or analytics page with graphs. **Statistics** is one table.
- A permanent administration rail in Review.
- Project-specific membership or roles.
- Editing identity-provider, deployment, storage, or billing configuration in
  the browser.
- Adding, deleting, or changing backend administration contracts solely for the
  frontend migration.
- Replacing the separate-origin artifact frame.

## Acceptance summary

The work is complete when a clean build serves one Artifact Server application;
all supported project, member, API-key, public-link, and optional Git operations
are available from its canonical settings routes; old URLs redirect safely; an
unauthorized direct route fails closed; equivalent browser behavior is proved;
and no legacy React entry or screen is present in the shipped bundle.
