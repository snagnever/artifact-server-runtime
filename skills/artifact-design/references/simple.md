# Simple: a small page in one pass

Use only this guide for a page with one job: a shared list, a poll, a sign-up sheet, notes, or a short text. It replaces the guides `pages`, `design`, `layouts`, `kit`, and `check`, and the call of `artifact_capabilities`. For a report, a dashboard, a chart, or a page with photos or files, read those guides instead. If the project has a design system, use its styles instead of the kit.

## 1. Write the page

Write `page/index.html`. This is a complete shared list. Change it for the task:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shopping list</title>
<meta name="description" content="What we must buy this week.">
<meta name="artifact-icon" content="shopping-cart">
<link rel="stylesheet" href="/.artifactserver/fonts/fonts.css">
<link rel="stylesheet" href="/.artifactserver/kit/1.css">
<style>
  :root { --accent: #1d6b3a; --font-display: "Nunito Sans", system-ui, sans-serif; }
  @media (prefers-color-scheme: dark) { :root { --accent: #7fd49a; } }
</style>
</head>
<body>
<main class="page narrow">
  <header><h1>Shopping list</h1><p class="lead" id="summary">Loading the list.</p></header>
  <section>
    <div class="cluster" id="new">
      <input class="grow" id="name" aria-label="New item" placeholder="Rice, 2 kg" maxlength="80">
      <button class="primary" id="add" type="button">Add</button>
    </div>
    <div class="cluster" id="problem" hidden>
      <span class="bad" id="reason" role="alert"></span>
      <button id="retry" type="button">Try again</button>
    </div>
    <ul class="rows" id="items"></ul>
  </section>
</main>
<template id="row"><li>
  <label class="check grow"><input type="checkbox"><span></span></label>
  <button class="quiet" type="button">Delete</button>
</li></template>
<script src="/.artifactserver/runtime.js"></script>
<script>
  const $ = (id) => document.getElementById(id);
  const {shared, whoami} = window.artifactServer.data;
  const items = shared("items");
  const reasons = {
    access_denied: "Sign in to use this list.",
    consent_required: "Allow the stored data to use this list.",
    quota_exceeded: "The list is full. Delete some items.",
    unavailable: "Open this page with its link to use the list.",
  };
  const rows = new Map();
  let stop = () => {};
  let visitor = false;

  function fail({code}) {
    $("reason").textContent = reasons[code] ?? "The last change was not saved.";
    $("problem").hidden = false;
  }
  async function save(change) {
    try {
      await change();
      $("problem").hidden = true;
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }
  function createRow(id) {
    const row = $("row").content.firstElementChild.cloneNode(true);
    const box = row.querySelector("input");
    box.addEventListener("change", async () => {
      const done = box.checked;
      if (!(await save(() => items.merge(id, {done})))) box.checked = !done;
    });
    row.querySelector("button").addEventListener("click", () => save(() => items.delete(id)));
    $("items").append(row);
    return row;
  }
  // Each row stays in the page, so the keyboard focus stays on its control.
  function show({documents}) {
    const left = documents.filter(({value}) => !value.done).length;
    $("summary").textContent = documents.length === 0
      ? "Nothing to buy. Add the first item."
      : `${left} of ${documents.length} items to buy`;
    const ids = new Set(documents.map(({id}) => id));
    for (const [id, row] of rows) if (!ids.has(id)) { row.remove(); rows.delete(id); }
    for (const {id, value} of documents) {
      if (!rows.has(id)) rows.set(id, createRow(id));
      const row = rows.get(id);
      const text = row.querySelector("span");
      text.textContent = value.name;
      text.classList.toggle("done", value.done);
      row.querySelector("input").checked = value.done;
      row.querySelector("input").disabled = visitor;
      row.querySelector("button").hidden = visitor;
      row.querySelector("button").setAttribute("aria-label", `Delete ${value.name}`);
    }
  }
  async function add() {
    const name = $("name").value.trim();
    if (name === "") return $("name").focus();
    if (await save(() => items.set(crypto.randomUUID(), {name, done: false}))) $("name").value = "";
  }
  async function start() {
    stop();
    // Without an account, a person can only read.
    visitor = await whoami().then(({visitorId}) => visitorId === null, () => false);
    $("new").hidden = visitor;
    $("problem").hidden = true;
    stop = items.watch({orderBy: {field: ["$createdAt"], direction: "asc"}, limit: 200}, show, (error) => {
      $("summary").textContent = "The list is not available.";
      fail(error);
    });
  }
  $("add").addEventListener("click", add);
  $("name").addEventListener("keydown", ({key}) => { if (key === "Enter") add(); });
  $("retry").addEventListener("click", start);
  start();
</script>
</body>
</html>
```

- **Blocked:** form submission, `alert`, `confirm`, `prompt`, `localStorage`, requests and images from other sites. Do not put a control at the bottom center, or name a variable `document`.
- **Kit:** also `.bar`, `.card`, `.split`, `.segments`, `.facts`, `.message`, `.muted`, `.good`, `.warn`, and `dialog`. Take the accent and the title font from the subject, for both themes. Fonts: Archivo, Barlow Condensed, Courier Prime, Fraunces, IBM Plex Sans, Nunito Sans, Source Serif 4.
- **Icon:** `list-checks`, `vote`, `calendar`, `utensils`, `wallet`, `house`, `users`, `gift`, or a name from `artifact_guide` without a topic.
- **Text:** the language of the user. Never show invented data as stored data.

**Data.** Each value is a JSON object. `shared(name)` has `watch`, `list`, `get(id)`, `set(id, value)`, `merge(id, fields)`, and `delete(id)`. Each item has `{id, value, author, createdAt, updatedAt}`. `await window.artifactServer.data.whoami()` returns `{visitorId, manager}`. For one answer per person, use `visitorId` as the ID, and count only items where `id` equals `author`. For more than 200 items or for a query, read `artifact_capabilities`.

**Declaration:** `{"version": 1, "data": {"collections": {"items": {"read": "member", "write": "member"}}}}`. With `write` `member`, each person changes everything. With `author`, each person changes only their own documents. With `manager`, only the owner writes. Without an account, a person reads only `read` `public` and writes nothing. Ask the user before `public`. A page without data needs no declaration and no script of the server.

## 2. Test it here

Replace SERVER and DECLARATION. The last line prints the port.

```sh
mkdir -p page/.artifactserver/kit
curl -fsS SERVER/page-test.js -o page/.artifactserver/runtime.js
curl -fsS SERVER/page-kit/1.css -o page/.artifactserver/kit/1.css
echo '{"declaration": DECLARATION}' > page/.artifactserver/test.json
python3 -u -m http.server 0 --bind 127.0.0.1 --directory page > server.log 2>&1 &
sleep 1; cat server.log
```

Open the page one time in a browser. Use each control, and look at it 400 px wide in the light theme and 1280 px wide in the dark theme. These calls in the page test the other cases:

- `artifactServerTest.changeAs("vis_ben", {collection: "items", id: "b1", value: {name: "Milk", done: false}})` is a change of another person.
- `artifactServerTest.configure({failures: {set: "quota_exceeded"}})` makes each `set` fail. `failures: {}` ends it.

The server fonts do not load in this test. Without a browser, read the source again and tell the user that you did not see the page.

## 3. Publish

Send `page/index.html` with `artifact_create_upload` and `artifact_commit_upload`, without `.artifactserver`. Put the declaration in `target.runtime`. Without files on disk, use `artifact_publish_text` with `runtime`. Then open `links.artifact` one time: it is sufficient to see that the page is there. Skip this look if you have no browser tool or if Review asks you to sign in. Review keeps a connection open, so do not wait for an idle network. Give this link to the user, and say what you tested.
