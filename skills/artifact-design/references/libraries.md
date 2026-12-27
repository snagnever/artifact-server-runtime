# Libraries: Google Fonts and JavaScript libraries

A page can load fonts, styles, and scripts from the hosts below. Review blocks each other host, and the user sees no message.

## Hosts

| Host | Scripts | Styles | Fonts |
| --- | --- | --- | --- |
| `fonts.googleapis.com` | | yes | |
| `fonts.gstatic.com` | | | yes |
| `cdn.jsdelivr.net/npm/` | yes | yes | yes |
| `cdnjs.cloudflare.com` | yes | yes | yes |
| `unpkg.com` | yes | yes | yes |
| `code.jquery.com`, `cdn.plot.ly`, `cdn.tailwindcss.com` | yes | | |
| `cdn.jsdelivr.net/pyodide/`, `cdn.jsdelivr.net/gh/python-visualization/` | yes | | |

- These hosts supply only code, styles, and fonts. `fetch` and `WebSocket` to them are blocked, as to each other host.
- Images of a library, such as the marker images of Leaflet, do not load in a page with a runtime declaration. Draw them with SVG or CSS, or publish the files.

## Google Fonts

You can use each family of Google Fonts. Put the stylesheet in the `<head>`, and name only the families and weights that the page uses:

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400;700&amp;family=IBM+Plex+Sans:wght@400;600&amp;display=swap">
<style>
  h1 { font-family: "Source Serif 4", Charter, Cambria, serif; }
  body { font-family: "IBM Plex Sans", system-ui, sans-serif; }
</style>
```

- Use at most three families. Keep `display=swap`.
- Always write system fonts after the family. A reader without an internet connection sees those.
- If the design system of the project has its own font, publish that file with the page and use `@font-face`.

## Fonts of the server

The server also delivers eight families itself. Use them if the readers have no internet connection, or if the user does not want a request to Google:

```html
<link rel="stylesheet" href="/.artifactserver/fonts/fonts.css">
```

The families are Archivo, Barlow Condensed, Courier Prime, Fraunces, IBM Plex Mono, IBM Plex Sans, Nunito Sans, and Source Serif 4. The names are the same as in Google Fonts, so the other CSS does not change. The files have Latin letters with accents, weights from 400 to 700, and no italic. Courier Prime has only 400 and 700. IBM Plex Mono ends at 600. A test on your own computer does not show these fonts, only the system fonts after them.

## JavaScript libraries

First decide if you need one. Plain HTML, CSS, and JavaScript are sufficient for most pages: a filter, tabs, a sorted table, a small chart in SVG. A library is good when it does work that is long or difficult to write.

These libraries work in Review, in a page with data too. The addresses start with `https://cdn.jsdelivr.net/npm/`:

| Work | Library | Address |
| --- | --- | --- |
| Usual charts | Chart.js | `chart.js@4.6.3/dist/chart.umd.min.js` |
| Large or combined charts | ECharts | `echarts@6.1.0/dist/echarts.min.js` |
| Scientific charts, 3D surfaces | Plotly | `plotly.js-dist-min@4.3.1/plotly.min.js` |
| A custom drawing from data | D3 | `d3@7.9.2/dist/d3.min.js` |
| Diagrams from text | Mermaid | `mermaid@12.4.1/dist/mermaid.min.js` |
| 3D scenes | Three.js | `three@0.187.0/build/three.module.js`, a module |
| Maps | Leaflet | `leaflet@1.9.4/dist/leaflet.js` and `leaflet@1.9.4/dist/leaflet.css` |
| Formulas | KaTeX | `katex@0.19.1/dist/katex.min.js` and `katex@0.19.1/dist/katex.min.css` |
| Colors in code | highlight.js | `@highlightjs/cdn-assets@11.12.0/highlight.min.js` and `styles/github.min.css` beside it |
| Markdown to HTML | marked and DOMPurify | `marked@18.4.1/lib/marked.umd.js` and `dompurify@3.5.1/dist/purify.min.js` |
| Drag and sort | SortableJS | `sortablejs@1.15.7/Sortable.min.js` |
| CSV files | Papa Parse | `papaparse@5.7.1/papaparse.min.js` |
| Utility classes | Tailwind CSS 4 | `@tailwindcss/browser@4.3.5/dist/index.global.js` |

```html
<div style="height: 280px"><canvas id="sales" role="img" aria-label="Sales: north 12, south 19"></canvas></div>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js"></script>
<script>
  new Chart(document.querySelector("#sales"), {
    type: "bar",
    data: {labels: ["North", "South"], datasets: [{label: "Sales", data: [12, 19]}]},
    options: {maintainAspectRatio: false},
  });
</script>
```

Rules:

- Name the exact version, as in the table. An address without a version changes later and can break the page.
- For another library, choose a file that runs directly in a browser (UMD or a module), from a version that is at least two weeks old. Look at the page before you give its link.
- Put the text of the page in the HTML, not in the result of a library. If a library does not load, show a message in its place.
- A library runs with the rights of the page, so it can read the stored data. Use known packages only.
- Never put data of a person in the address of a font, a style, or a script. The host receives that address.
- Clean the HTML that a library makes from stored text, for example with DOMPurify.
- The tiles of a Leaflet map are images of another host. They load only in a page without a runtime declaration. With a declaration, draw the areas yourself.

## What does not work

- **Libraries that make code from text while the page runs** (`eval`). Alpine.js and the templates of Vue in the HTML do not work. Vue with render functions works.
- **Pyodide.** Its script loads, but Review blocks its WebAssembly files, so Python does not start. Calculate the values before you publish.
- **Source code that needs a build,** such as JSX or TypeScript. Build the page first and publish the result.

If the page must work without an internet connection, publish the library as a file of the version, and use the fonts of the server.
