# Themes: six ready characters

A theme answers the choices of the guide `design`: ground, accent, voice, and edge. Use a theme when the user has no design system and the subject does not suggest its own character. Take the theme that fits the readers, not the first one. You can change a value, but then check it again with `palette_check`.

Each row has the values of the variables. `text`, `muted`, and `accent` have a contrast of at least 4.5:1 with `background` and with `surface`.

## Harbor

Cool and plain. For reports, operations, and technical documents. Voice: Editorial for a report, Neutral for operations. Edge: 4 px.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #f6f8fa | #ffffff | #17212b | #52606d | #1b5fa8 | #d5dde5 |
| dark | #10161d | #19222c | #e4eaf0 | #9aa8b5 | #7db4ec | #2c3845 |

## Orchard

Fresh and calm. For a neighborhood, food, nature, and education. Voice: Warm. Edge: 10 px.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #f4f8f1 | #ffffff | #1b2a1d | #50614f | #2c6b2f | #d3dfce |
| dark | #111812 | #1a241b | #e3ece2 | #9bab99 | #8fcf87 | #2c3a2d |

## Press

Black on white with one red. For long texts, news, and opinions. Voice: Bookish, also for the text; `system-ui` for tables and labels. Edge: 0.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #ffffff | #f5f5f5 | #161616 | #595959 | #b3192b | #d9d9d9 |
| dark | #171717 | #212121 | #ededed | #a6a6a6 | #ff8a8a | #383838 |

## Plum

Quiet with a strong accent. For culture, events, and invitations. Voice: Bookish. Edge: 0.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #f8f6fa | #ffffff | #271c30 | #655a70 | #7a2f8f | #ded6e4 |
| dark | #18131d | #231c2a | #ece6f0 | #aca0b6 | #d79be8 | #3a3044 |

## Signal

Direct, with yellow blocks. For public notices, instructions, and safety. Voice: Signage, in large sizes. Edge: 0. Use `#ffcc33` as the background of one important block, with the text `#1d1a10` in both modes.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #fafaf7 | #ffffff | #1d1a10 | #5e5a4c | #7a5600 | #dedbd0 |
| dark | #16150f | #211f17 | #f0ede2 | #aea895 | #f5c542 | #3a372b |

## Lagoon

Clean and light. For a product, health, and travel. Voice: Neutral, with `ui-monospace` for codes and measurements. Edge: 10 px.

| Mode | background | surface | text | muted | accent | border |
| --- | --- | --- | --- | --- | --- | --- |
| light | #f2f9f9 | #ffffff | #11292b | #4b6163 | #0b6b70 | #cde0e0 |
| dark | #0d1819 | #152425 | #dfeeee | #93abad | #63cdd1 | #263b3d |

## Use a theme

```css
:root {
  color-scheme: light dark;
  --background: #f6f8fa; --surface: #ffffff; --text: #17212b;
  --muted: #52606d; --accent: #1b5fa8; --border: #d5dde5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --background: #10161d; --surface: #19222c; --text: #e4eaf0;
    --muted: #9aa8b5; --accent: #7db4ec; --border: #2c3845;
  }
}
```

On a button with the color `accent`, write the text in `background`. For the colors of a chart, read the guide `charts`. The state colors of the guide `kit` are readable on all six themes. A theme gives no signature: make it for the subject, as the guide `design` says.

Source: the format of a named theme with colors, type, and use comes from theme-factory in github.com/anthropics/skills, Apache License 2.0. The themes are new.
