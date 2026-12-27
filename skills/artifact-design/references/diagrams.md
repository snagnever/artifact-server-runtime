# Diagrams: draw how it works

## Decide if you need one

Draw a diagram when the relations are the content: a flow, a sequence between systems, a structure, or a state that changes. If a list or a table says the same, use the list or the table.

Write one sentence that the diagram must prove, such as "A failed payment returns to the queue three times". If you cannot write it, you are not ready to draw.

## Draw the mechanism

- Show what happens, not only the names of the parts. Boxes with names and lines without labels say very little.
- Give each arrow a label with a verb or with the thing that moves: "sends order", "retries after 5 s".
- Show the important exception: what happens after an error.
- Use at most about nine boxes. Divide a larger system into an overview and details. If the reader must see all items, put them in rows by level, draw the lines between the levels, and make only the lines of the selected item strong.
- Choose one direction, from left to right or from top to bottom. The usual path is straight, and the exceptions leave it.
- Use one shape for one type of thing. Use the accent for one path or one part, and neutral colors for the others.
- Use the names that the text and the code use.

## Make the SVG

Write the SVG in the HTML. A reviewer can then select its text, and it follows the theme:

```html
<figure>
  <div style="overflow-x: auto">
    <svg viewBox="0 0 640 150" role="img" aria-labelledby="flow-title" style="min-width: 560px; width: 100%">
      <title id="flow-title">A failed payment returns to the queue</title>
      <defs>
        <marker id="arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0 0 8 4 0 8z" fill="var(--muted)"/>
        </marker>
      </defs>
      <g fill="var(--surface)" stroke="var(--border)">
        <rect x="10" y="30" width="150" height="50" rx="6"/>
        <rect x="400" y="30" width="150" height="50" rx="6"/>
      </g>
      <g fill="var(--text)" font-size="15" text-anchor="middle">
        <text x="85" y="60">Queue</text>
        <text x="475" y="60">Payment API</text>
      </g>
      <g fill="none" stroke="var(--muted)" stroke-width="1.5" marker-end="url(#arrow)">
        <path d="M160 45H400"/>
        <path d="M475 80V120H85V80"/>
      </g>
      <g fill="var(--muted)" font-size="13" text-anchor="middle">
        <text x="280" y="37">sends payment</text>
        <text x="280" y="112">returns after an error, 3 times</text>
      </g>
    </svg>
  </div>
  <figcaption>The queue sends each payment again up to three times.</figcaption>
</figure>
```

- Put the boxes on a grid with equal distances. Start and end each line at the edge of a box.
- SVG text does not wrap. Keep a label to a few words, or divide it into `<tspan>` lines. Estimate its width: the number of characters times 0.6 times the font size. The box must be at least 24 px wider.
- Put a label above its line, not on it. Keep 8 px between the label and other lines.
- Take each color from a CSS variable. Do not write a white fill, because it stays white in the dark theme.
- Give each marker and each title an `id` that is unique in the page.
- On a narrow screen, let the diagram scroll in its container, or draw it from top to bottom. Do not make the text smaller than 12 px.

## Other forms

- Artifact Server shows Mermaid diagrams in a published Markdown file. In an HTML page, Mermaid needs its script as a published file, so SVG is usually better.
- Use HTML and CSS for a timeline, a tree of files, or a comparison in columns. Their text wraps by itself.

After you publish, look at the diagram with the guide `check`: labels that touch a line are the most frequent fault, and you cannot see them in the source.
