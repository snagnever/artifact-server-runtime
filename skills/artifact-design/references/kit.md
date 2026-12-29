# Kit: the fixed part as a style sheet

The server delivers the kit to each page. Load it in the `<head>`, and do not copy its rules into the page:

```html
<link rel="stylesheet" href="/.artifactserver/kit/1.css">
```

Your own rules win over the kit without `!important`, because it is in the cascade layer `kit`. A design system of the project replaces it. The content of `1.css` never changes, so a page keeps its look. A copy of the page outside this server does not have the style sheet: put its text in a `<style>` element for such a page. The text is at `/page-kit/1.css` on the address of the server. For a local test, save it as `.artifactserver/kit/1.css` beside the page.

## Set the variables

The kit has a light and a dark theme. Define the colors again in your `<style>` for both themes, from the character of the page. These are the values of the kit:

```css
:root {
  --background: #eef1f3; --surface: #ffffff; --text: #18222c;
  --muted: #55616d; --accent: #1f4b5f; --border: #d0d7dc;
  --good: #1d6b3a; --warn: #7d4800; --bad: #b3261e;
  --fill: var(--accent); --on-fill: var(--background);
  --font-display: Archivo, "Arial Narrow", Arial, sans-serif;
  --font-text: "IBM Plex Sans", system-ui, sans-serif;
  --font-code: "IBM Plex Mono", ui-monospace, monospace;
  --radius: 4px; --row: 12px; --section: 64px; --control: 40px; --bar: 0px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --background: #12181d; --surface: #1b232a; --text: #e7ecef;
    --muted: #9aa6b0; --accent: #8cc4d6; --border: #303a43;
    --good: #7fd49a; --warn: #f0b45c; --bad: #ff9a90;
  }
}
```

`--size`, `--small`, and `--title` are the sizes of the text. The class `work` on the body makes the text, the rows, and the controls smaller.

## Classes

| Class | Function |
| --- | --- |
| `.page`, `.narrow` | The column of a reading page. With `.narrow`, it is 46rem wide, for a list or a form. |
| `.work`, `.bar`, `.workspace`, `.panel` | A work page: its density, the sticky bar of controls, the view with a panel beside it, and the panel |
| `.stack`, `.cluster`, `.split`, `.scroll` | A column with spaces, a row that wraps, two parts of 2 to 1, and a box that scrolls to the side |
| `.lead`, `.muted`, `.label`, `.code` | The text below a title, quiet text, the label of a field, and a code such as `RQ1` |
| `.facts` | A `dl` with name and value pairs |
| `.rows`, `.grow`, `.check`, `.done` | A list with an action on each row, the part that takes the free width, the label of a check box, and a completed item |
| `.card`, `.category`, `.pic` | An item that a person opens, its colored edge, and its drawing |
| `.good`, `.warn`, `.bad` | The color of a state |
| `.message` | A line that says what changed |
| `.primary`, `.quiet`, `.button` | The main button, a button without a border, and a link that looks like a button |
| `.segments`, `.chip` | A choice between views, and a filter |
| `.number`, `.records` | A cell with a number, and a table that becomes blocks on a phone |

The kit also gives a style to headings, tables, form controls, `dialog`, and the focus ring. On a narrow screen, `.split` and `.workspace` have one column.

## Use it

- A reading page is `<main class="page">` with `header` and `section` elements. A work page has `<body class="work">`, a `.bar`, and a `<main class="workspace">` with the view and an `<aside class="panel">`.
- Set a category on the item: `<a class="card category" style="--category: var(--series-1)">`. A `.code` in it and a `.chip` take it.
- `.segments` holds buttons for one choice, `.chip` is a filter. Both use `aria-pressed`. Use `.primary` one time in each view.
- If the accent is too light for text, set `--fill` and `--on-fill` for the main button, and a darker `--accent`.
- `.message` says what changed and holds **Undo**. `.pic` holds a line drawing (SVG with `currentColor`).
- `.records` on a table makes each row a block on a phone. Each `td` has the column name in `data-label`.
- Set `--bar` to the height of the sticky bar.
- Write each state in words: `<b class="bad">4 days late</b>`.
- For another ground, define the six colors again for both themes. Check all colors with `palette_check`.

## Fonts

The server also has the three families of the kit and five others, without a public host: `<link rel="stylesheet" href="/.artifactserver/fonts/fonts.css">`. With Google Fonts:

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@700&amp;family=IBM+Plex+Mono:wght@500&amp;family=IBM+Plex+Sans:wght@400;600&amp;display=swap">
```

The guide `libraries` has the rules.
