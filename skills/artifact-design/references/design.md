# Design: a page made for its subject

## Follow what exists

1. The words of the user decide. If the user names a style, use it, also when this guide advises against it.
2. Then look for the design system of the project: `DESIGN.md`, `AGENTS.md`, `CLAUDE.md`, a theme file, CSS variables, or an existing page. Use its colors, fonts, spacing, and components. Do not add a second style.
3. Only then make your own choices. The guide `themes` has ready sets of colors, if the user asks for a theme or the subject suggests no colors. Tell the user in one sentence which direction you chose. Do not stop to ask for approval.

## Plan before you write

Write a short plan for yourself:

- **Subject:** who reads this page, and the one thing that they must do or know.
- **Color:** four to six named values: background, surface, text, muted text, accent, and border.
- **Type:** one or two families and their roles, and a scale of four or five sizes.
- **Layout:** one sentence and a small sketch. Say what the reader sees first.
- **One idea:** the element that a reader will remember. Keep everything around it quiet. The idea must not make a number or an instruction harder to read.

Then compare the plan with the subject. If the same plan fits any other page, change the part that is generic. Take the ideas from the subject itself: its materials, its words, its documents, its places. A page for a bakery and a page for a bank must not look related.

Match the effort to the request. A status page needs order and clear type. A launch page needs a stronger idea.

## Avoid the generic look

These patterns show that nobody made a choice. Use one only if the user asks for it or the content needs it:

- a cream background with a serif headline and a terracotta accent
- an almost black background with one bright green or orange accent
- a purple to blue gradient, or gradient text
- each piece of content in an identical rounded card with the same soft shadow
- a small label in capitals above each headline
- numbers such as 01, 02, 03 on content that is not a sequence
- one word of the headline in another color or in italics
- an emoji as an icon
- a large number with a small label and a gradient as the opening

## Type

- Set body text at 16 px or more, with a line height near 1.5 and at most 75 characters in a line.
- Make the difference between levels clear in size, weight, or space.
- System fonts are always available: `system-ui`, `ui-serif`, `ui-monospace`. For another font, use Google Fonts, as the guide `libraries` shows, or publish the file with the page.
- Use `font-variant-numeric: tabular-nums` for numbers in a column.
- Use `text-wrap: balance` for headlines.

## Layout

- Use space and alignment to show which things belong together. Add a border or a box only when space is not sufficient.
- Use grid or flex with `gap`, not margins on each child.
- The page must work at 400 px without a horizontal scroll bar. Put a wide table, a code block, or a diagram in its own container with `overflow-x: auto`.
- Make a touch target at least 44 px high.

## Light and dark theme

Review follows the theme of the system of the person. Define the colors one time as variables and change only the variables:

```css
:root {
  color-scheme: light dark;
  --background: #f7f8f6; --text: #1c2420; --muted: #56615b; --accent: #1f6b4a;
}
@media (prefers-color-scheme: dark) {
  :root { --background: #121815; --text: #e6ebe7; --muted: #9ba8a1; --accent: #7fd1a8; }
}
```

Always set the background and the text color of `body`, both from variables. Do not invert the light colors. Choose the dark values, and check each pair again. If the design needs one fixed theme, set `color-scheme` to that theme.

## Accessibility

- Contrast: at least 4.5:1 for text, and 3:1 for large text, controls, and chart marks. The tool `palette_check` calculates it.
- Use real elements: `button`, `label`, `nav`, `main`, `table`, and headings in order.
- Keep a visible focus style: `:focus-visible`.
- Do not use color alone for a meaning. Add a word or a shape.
- Give each informative image an `alt` text.
- Stop movement for `prefers-reduced-motion: reduce`.

## Words

- Use the language of the user and the words that the reader knows. Do not name internal parts of the system.
- A button says what happens: "Save changes", not "Submit". The message after it uses the same verb: "Changes saved".
- An error says what happened and what to do. It does not apologize.
- An empty view says what will be there and how to start.
- Do not invent facts, quotes, numbers, or logos to fill a layout. If the content is missing, leave the section out or mark the text clearly as an example.

## Before you publish

Read the page one time as the reader. Remove one decoration that has no function. Then read the guide `check`.

Source: adapted and changed from frontend-design in github.com/anthropics/skills, Apache License 2.0.
