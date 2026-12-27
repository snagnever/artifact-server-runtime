# Charts: show the answer to one question

## Choose the form

First write the question of the reader. Then choose the form:

| Question | Form |
| --- | --- |
| How much is it now? | The number as text, with its unit and its comparison |
| Which is larger? | Horizontal bars, in order of value |
| How does it change in time? | A line, or columns for a few periods |
| How do parts make a total? | One divided bar for up to five parts, or a table |
| How do two measures relate? | A scatter plot |
| How are values spread? | A histogram or a dot plot |
| What are the exact values? | A table |

- For fewer than four values, a sentence or a table is usually better than a chart.
- Use one value axis. For two different units, make two charts, one above the other.
- Bars start at zero. A line can start at another value, if the axis shows it.
- Do not use 3D, a pie with many parts, or a picture that makes values hard to compare.

## Say the result

- The title of the chart is the result: "Repairs grew until May". The unit and the period are in a smaller line below it.
- Write the value on the mark if there are up to about ten marks. Then the axis is not necessary.
- Write the name of a line at its end. Use a legend only when a label has no space.
- Use thin lines in a quiet color for the grid, or no grid. The data is the darkest thing in the chart.
- Mark an estimate, a missing period, and an unfinished period. Do not draw zero for a missing value.
- Format numbers and dates for the language of the page.

## Colors

- For one series, use one color: the accent of the page. To show one important value, use the accent for it and gray for the others.
- Give each category one color in the complete page. Do not give a color a second meaning in the charts of the page.
- For more than six categories, group the small ones or make one small chart for each category.
- For an ordered value, use steps of one color from light to dark.
- For good and bad, add a word or a sign, because many people do not see the difference between red and green.

These sets pass `palette_check` on the backgrounds that they name. Use the first colors first:

| Set | Background | Colors |
| --- | --- | --- |
| categorical | #ffffff | #1a4588 #a44306 #22a38e #701925 #a98900 #7b57d4 |
| categorical | #14181c | #80abf5 #e59153 #4fd6bf #d63a80 #fad449 #8f60e9 |
| sequential | #ffffff | #cfe3f2 #9cc4e0 #64a1cb #2f7bb0 #125a8c #063a61 |
| sequential | #14181c | #2a4a63 #35688c #4a88b5 #6fa9d3 #9ecae9 #d6ebf9 |

If you use other colors, or another background, call `palette_check` with the background, the colors, and the kind. It calculates the contrast and the difference between the colors for typical vision and for three types of color vision deficiency. Correct each problem that it returns. If the colors of the user do not pass, keep them, also separate the series with a direct label, a marker shape, or a dashed line, and tell the user. In the dark theme, use lighter values of the same colors. Check the light set and the dark set separately.

## Bars in HTML

Bars with the value beside them do not need a chart library. `--quiet` is the gray for the bars that are only context.

```html
<div class="bars" role="img" aria-label="The last tour took 21 of 25 people">
  <span>May</span><i style="--value: 32"></i><b>32</b>
  <span>June</span><i class="main" style="--value: 21"></i><b>21</b>
</div>
<style>
  .bars { --most: 40; --limit: 25; display: grid; gap: 8px 12px; align-items: center;
    grid-template-columns: max-content minmax(0, 1fr) max-content; }
  .bars i { height: 18px; background:
    linear-gradient(var(--text), var(--text)) calc(100% * var(--limit) / var(--most)) 0 / 2px 100% no-repeat,
    linear-gradient(var(--fill-bar, var(--quiet)), var(--fill-bar, var(--quiet))) 0 0 / calc(100% * var(--value) / var(--most)) 100% no-repeat; }
  .bars .main { --fill-bar: var(--accent); }
  :root { --quiet: #8b98a3; }
  @media (prefers-color-scheme: dark) { :root { --quiet: #667480; } }
</style>
```

Write the name and the value of the limit in the caption or above its line. Remove the first gradient if there is no limit.

## Build it

- Draw a small chart as SVG or as HTML bars in the page. For a large or interactive chart, use a library from the guide `libraries`.
- Use a `viewBox` and `width: 100%`. At 400 px, a text of the chart must be at least 12 px high. If it is smaller, use another layout for a narrow screen, such as horizontal bars.
- Take the colors from CSS variables, so that the chart follows the theme: `fill: var(--series-1)`.
- Give the SVG `role="img"` and an `aria-label` with the result. Put the values in a table below the chart, or in a `<details>` element.
- A value that appears on hover must also be in the page without hover, because a touch screen has no hover.
- Write the values one time. The best place is the HTML table below the chart: the script reads the table, draws the chart, and calculates the totals.
- Do not invent values. If the user gave no data, ask for it or say that the values are an example, in the chart itself.
