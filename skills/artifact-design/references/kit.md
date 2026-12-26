# Kit: the fixed part as CSS

Copy the style sheet into a `<style>` element. Remove what you do not use. A design system of the project replaces this kit. Your own rules win over the kit, because it is in a cascade layer. Set the variables first.

```css
@layer kit {
  :root {
    color-scheme: light dark;
    --background: #eef1f3; --surface: #ffffff; --text: #18222c;
    --muted: #55616d; --accent: #1f4b5f; --border: #d0d7dc;
    --fill: var(--accent); --on-fill: var(--background);
    --good: #1d6b3a; --warn: #7d4800; --bad: #b3261e;
    --font-display: Archivo, "Arial Narrow", Arial, sans-serif;
    --font-text: "IBM Plex Sans", system-ui, sans-serif;
    --font-code: "IBM Plex Mono", ui-monospace, monospace;
    --size: 1rem; --small: 0.875rem; --title: clamp(2.125rem, 1.5rem + 2.6vw, 3.5rem);
    --radius: 4px; --row: 12px; --section: 64px; --control: 40px;
    --bar: 0px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --background: #12181d; --surface: #1b232a; --text: #e7ecef;
      --muted: #9aa6b0; --accent: #8cc4d6; --border: #303a43;
      --good: #7fd49a; --warn: #f0b45c; --bad: #ff9a90;
    }
  }
  .work { --size: 0.875rem; --small: 0.75rem; --title: 1.625rem;
    --row: 6px; --section: 24px; --control: 32px; --bar: 50px; }
  @media (pointer: coarse) { :root, .work { --control: 44px; }
    input, select, textarea { font-size: 1rem !important; } }
  *, ::before, ::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; background: var(--background); color: var(--text);
    font: var(--size)/1.5 var(--font-text); overflow-wrap: break-word; }
  h1, h2, h3, p, ul, ol, dl, figure { margin: 0; }
  h1, h2 { font-family: var(--font-display); text-wrap: balance; }
  h1 { font-size: var(--title); line-height: 1.1; letter-spacing: -0.02em; }
  h2 { font-size: calc(var(--size) * 1.5); line-height: 1.2; }
  h3 { font-size: var(--size); }
  p, li, dd { max-width: 42rem; text-wrap: pretty; }
  a { color: var(--accent); text-underline-offset: 0.2em; }
  img, svg { max-width: 100%; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .lead { font-size: calc(var(--size) * 1.25); line-height: 1.45; }
  .muted, caption, figcaption { color: var(--muted); font-size: var(--small); }
  .label { color: var(--muted); font-size: var(--small); font-weight: 600; }
  .code { font: 500 var(--small)/1.5 var(--font-code); white-space: nowrap;
    color: var(--category, var(--muted)); }

  /* Arrangement */
  .page { max-width: 71rem; margin-inline: auto; padding: 40px 24px 104px; }
  .stack, .page > section, .page > header { display: grid; gap: 16px;
    grid-template-columns: minmax(0, 1fr); }
  .page > * + * { margin-top: var(--section); }
  .cluster { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; }
  .split { display: grid; gap: 24px 40px; align-items: start;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
  .scroll { overflow-x: auto; }
  .bar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap;
    gap: 8px 16px; align-items: center; padding: 8px 20px;
    background: var(--background); border-block: 1px solid var(--border); }
  .workspace { display: grid; align-items: start;
    grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); }
  .workspace > * { padding: 16px 20px 104px; }
  .panel { position: sticky; top: var(--bar); max-height: calc(100vh - var(--bar)); overflow-y: auto; background: var(--surface); border-inline-start: 1px solid var(--border); }

  /* Facts, tables, rows, and cards */
  .facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; }
  .facts dt { color: var(--muted); }
  .facts dd { margin: 0; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { padding: var(--row) 16px var(--row) 0; text-align: start; vertical-align: top;
    border-bottom: 1px solid var(--border); }
  thead th { color: var(--muted); font-size: var(--small); border-color: var(--text); }
  caption { text-align: start; padding-bottom: 8px; }
  th.number, td.number { text-align: end; }
  .rows { list-style: none; padding: 0; border-top: 1px solid var(--text); }
  .rows > li { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center;
    max-width: none; padding-block: var(--row); border-bottom: 1px solid var(--border); }
  .grow { flex: 1 1 12rem; }
  .card { display: block; padding: 8px 12px; background: var(--surface);
    border: 1px solid var(--border); border-radius: var(--radius); }
  .category { border-inline-start: 4px solid var(--category, var(--border)); }
  .status { font-weight: 600; }
  .good { color: var(--good); } .warn { color: var(--warn); } .bad { color: var(--bad); }

  .message { position: sticky; top: 0; z-index: 3; padding: 8px 12px;
    background: var(--text); color: var(--background); }

  /* Controls */
  button, .button, input, select, textarea { font: inherit; min-height: var(--control);
    padding: 4px 12px; border: 1px solid var(--muted); border-radius: var(--radius);
    background: var(--surface); color: var(--text); }
  button, .button { cursor: pointer; font-weight: 600; }
  .button { display: inline-flex; align-items: center; text-decoration: none; }
  .primary { background: var(--fill); border-color: var(--fill); color: var(--on-fill); }
  .segments { display: inline-flex; }
  .segments > * { border-radius: 0; margin-inline-start: -1px; }
  .segments > [aria-pressed="true"] { background: var(--text); color: var(--background); }
  .chip { display: inline-flex; gap: 8px; align-items: center; font-weight: 400; border-color: var(--border); }
  .chip::before { content: ""; width: 10px; height: 10px; border-radius: 50%;
    background: var(--category, var(--muted)); }
  .chip[aria-pressed="false"] { color: var(--muted); text-decoration: line-through; }
  summary { padding-block: 8px; cursor: pointer; font-weight: 600; }
  dialog { width: min(32rem, calc(100% - 32px)); padding: 24px; color: inherit;
    border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }

  @media (max-width: 56rem) {
    .page { padding-inline: 16px; }
    .split, .workspace { grid-template-columns: minmax(0, 1fr); }
    .panel { position: static; max-height: none; border-inline-start: 0; border-top: 1px solid var(--border); }
    .bar { position: static; }
    .records thead { display: none; }
    .records tr { display: block; padding-block: 8px; border-bottom: 1px solid var(--border); }
    .records :is(th, td) { display: block; border: 0; padding: 2px 0; }
    .records td::before { content: attr(data-label) " "; color: var(--muted); }
  }
}
```

## Use it

- A reading page is `<main class="page">` with `header` and `section` elements. A work page has `<body class="work">`, a `.bar`, and a `<main class="workspace">` with the view and an `<aside class="panel">`.
- Set a category on the item: `<a class="card category" style="--category: var(--series-1)">`. A `.code` in it and a `.chip` take it.
- `.segments` holds buttons for one choice, `.chip` is a filter. Both use `aria-pressed`. Use `.primary` one time in each view.
- If the accent is too light for text, such as yellow, set `--fill` and `--on-fill` for the main button, and a darker `--accent` for links.
- `.message` says what changed and holds **Undo**.
- `.records` on a table makes each row a block on a phone. Write the name of the column in `data-label` of each `td`.
- `--bar` is the height of the sticky bar. Set it to the true height.
- Write each state in words: `<span class="status bad">4 days late</span>`.
- For another ground, define the six colors again for both themes after the kit. Check them and the state colors with `palette_check`.

## Fonts

With a shell, put two or three font files in the page as data. Let a script insert the base64, and publish with `artifact_create_upload`.

```sh
npm pack @fontsource/archivo && tar xzf fontsource-archivo-*.tgz
base64 < package/files/archivo-latin-700-normal.woff2 | tr -d '\n'
```

```css
@font-face { font-family: Archivo; font-weight: 700;
  src: url("data:font/woff2;base64,…") format("woff2"); }
```
