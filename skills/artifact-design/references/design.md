# Design: a language for pages

Each page has a fixed part and a free part. The fixed part is the same on every page: the principles, the scales, and the behavior of tables, buttons, and states. The free part is the character, which you take from the subject. The guide `kit` has the fixed part as CSS. The guide `layouts` has the order of the content for each type of page.

## Follow what exists

1. The words of the user decide. If the user names a style, use it, also when this guide advises against it.
2. Then look for the design system of the project: `DESIGN.md`, `AGENTS.md`, `CLAUDE.md`, a theme file, CSS variables, or an existing page. Use its colors, fonts, spacing, and components instead of the kit. Do not mix the two.
3. If an earlier artifact belongs to the same work, keep its character, so that the pages look like one set.
4. Only then use this language. Tell the user in one sentence which character you chose. Do not stop to ask for approval.

## Principles

1. **The answer is first.** The reader sees the decision, the state, or the work without a scroll. The reasons come after it.
2. **The form shows the relation.** Things to compare are in a table. Steps are in a numbered list. A cause is in a sentence. Do not cut connected text into boxes.
3. **One thing is loudest.** Each screen has one element with the largest size or the strongest color. If two elements compete, make one quiet.
4. **Space makes the groups.** Use a small space inside a group and a space at least two times larger between groups. Add a line if space is not sufficient, and a box only for something that a person can take, move, or open.
5. **Color has a job.** The accent marks what to press or what to notice. State colors mark only a state. All other things use the text, muted, and border colors.
6. **Each state has a design.** Empty, loading, error, long text, and no permission are part of the page.
7. **Each page has a light and a dark theme.** The person chooses it in Review. See the guide `pages`.

## Two registers

Choose the register before the layout. A page can have a work part and a reading part, but one of them leads.

| | Work | Reading |
| --- | --- | --- |
| The reader | Explores, compares, marks, decides many times | Reads one time and understands or acts |
| Examples | Map of arguments, catalog, simulator, tracker, dashboard | Report, proposal, instructions, invitation |
| First screen | The controls and the content, in the full width | The answer |
| Text | 14 px, labels 12 px, close rows | 16 px, notes 14 px, open rows |
| Title | 24 to 28 px, one line | 34 to 56 px, larger only for an announcement |
| Order | Bar of controls, main view, panel with the details | One column with wide tables and charts |

A work page is dense because the reader compares things. Align everything, use one line weight, and keep the labels quiet. Put each list in a `--surface` box on the tinted ground. The accent is a deep color, and only the main button is filled with it. No dark or bright band repeats on the page.

## Scales

- Space: 4, 8, 12, 16, 24, 40, 64, 104 px. A value between two steps looks like an error.
- Weight: regular, and one strong weight.
- Text width: 42rem at most. Tables, charts, maps, and lists use the full width.
- Text starts at the same left edge as the tables and charts.
- Large text needs a line height of 1.1 and slightly tighter letters (-0.02em). Text needs 1.45 to 1.55.
- Use `tabular-nums` and right alignment for numbers in a column.

## Codes, categories, and sources

- **Codes.** Give each item, section, or field that people will mention a short code, and keep it in all views: `RQ1`, `ANT-04`, `1.3`. Set it in a monospace font. A person can then write "change B2" in a comment. Do not number things that nobody will mention.
- **Categories.** Give each category one color and use it in every view: list, map, chart, and detail. Show it as a small mark or as one edge of the item, not as a large area. Always write the name too.
- **Sources.** Say where each important fact comes from, and when. Mark what you inferred or judged yourself with a visible label, separate from what the source says. End an analysis with what it does not cover.

## Character

Before you write, make these five choices from the subject. Write one short reason for each. If a reason also fits a different subject, choose again.

| Choice | Question | Range |
| --- | --- | --- |
| Ground | What material or place does the subject have? | White, or a neutral color with a small amount of the hue of the subject. Never pure gray beside a colored accent. |
| Accent | Which color do people already connect with the subject? | One color that you can read on the ground |
| Voice | How does the subject speak? | One headline family from the table below |
| Edge | Is it official, practical, or friendly? | `--radius` 0, 4, or 10 px, the same for all corners |
| Line | Is it a document or an object? | Rules between rows, or surfaces with a thin border. No shadow, except on a layer above the page. |

The voice shows how the subject speaks to these readers, not that it is about technology. A page about the software of a clinic can be Warm. Compare two rows before you choose, and do not take the same voice for each page.

A page uses three roles of type: the voice for titles, a neutral family for text, and a monospace family for codes. All of these fonts have an open license:

| Voice | Font, then the system fonts that replace it | Fits |
| --- | --- | --- |
| Archive | Courier Prime, `"Courier New", monospace` | Research, evidence, an argument, an audit |
| Bookish | Fraunces, `"Iowan Old Style", "Palatino Linotype", serif` | Culture, personal money, food, history |
| Editorial | Source Serif 4, `Charter, Cambria, serif` | Decisions, reports, analysis, opinion |
| Signage | Archivo, `"Arial Narrow", Arial, sans-serif` | Places, travel, catalogs, events |
| Warm | Nunito Sans, `Seravek, "Gill Sans", Calibri, sans-serif` | Health, school, community |
| Neutral | IBM Plex Sans, `system-ui, sans-serif` | Software, and a tool that people use each day |

For text and codes, IBM Plex Sans and IBM Plex Mono, or `system-ui` and `ui-monospace`, work with each voice. Load them from Google Fonts, as the guide `kit` shows. Keep the system fonts of the row after the family, for a reader without an internet connection.

**Signature.** Give the page one element that only this subject can have, and that carries information: a tide line behind the hours, threads between the cards of an argument, one ruler of days for all deadlines. It is a view of the data, not a picture of an object, such as a film strip behind the numbers. On a work page, draw it with the text, border, and category colors. Test it: without it, the reader must lose a fact. If you find none, use a strong title.

## Avoid the generic look

Use one of these patterns only if the user asks for it or the content needs it:

- a cream background with a serif headline and a terracotta accent
- an almost black background with one bright green or orange accent
- a purple to blue gradient, or gradient text
- each piece of content in an identical rounded card with the same soft shadow
- a colored edge or a color that has no meaning; an edge that shows a category is good
- a small label in capitals above each headline; a label for a field or a group is good
- a row of large numbers at the top that no sentence explains
- numbers such as 01, 02, 03 on content that is not a sequence
- one word of the headline in another color or in italics
- an emoji as an icon

## Accessibility

- Contrast: at least 4.5:1 for text, and 3:1 for large text, controls, and chart marks. The tool `palette_check` calculates it.
- Use real elements: `button`, `label`, `nav`, `main`, `table`, and headings in order.
- Do not use color alone for a meaning. Add a word or a shape.
- Give each informative image an `alt` text.
- A control is at least 44 px high on a touch screen. With a mouse, 32 px is sufficient.
- Use movement only to show a change, for less than 200 ms.

Source: adapted and changed from frontend-design in github.com/anthropics/skills, Apache License 2.0.
