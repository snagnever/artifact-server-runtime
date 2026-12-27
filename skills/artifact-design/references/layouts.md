# Layouts: the order of the content

Choose the type by what the reader does, not by the name that the user gives the page. If the page has two types, one leads and the other is a section of it.

## Types of page

### Decision: the reader says yes or no

- First screen: the recommendation as the title, the date or the cost, and what happens if the answer is no.
- Then: the options in one table with the same criteria, the evidence, the risks, and the people who are responsible.
- Say what is not known. A reader finds a hidden risk later and then trusts nothing.

### Report: the reader wants to understand

- First screen: the result in the title, and a summary of two or three sentences that is complete without the rest.
- Then: one section for each finding. Its heading is the finding: "Repairs grew until May", not "Repairs". The evidence is directly below it.
- Last: the method, the sources, and the complete table in `details`.

### Dashboard: the reader looks often

- First screen: what needs an action now, then the measures, each with its unit, period, and comparison.
- Keep each measure in the same place on each visit. Order by importance, not by data source.
- Say when the data was updated. If all is well, say it in words.

### Explorer: the reader finds connections in much content

- First screen: a title of one line, a bar of controls that stays at the top, and the main view.
- Offer two or three views of the same items, such as a map, a list, and a table. The selection and the filters stay when the view changes.
- One panel shows the details of the selected item: beside the view on a wide screen, below it or over it on a narrow one. All views use the same panel.
- Without a selection, the panel teaches the reader: what a card is, what a color and a line mean, where the data comes from.
- Start with the most important items and let the reader add detail in steps: "Core", "Support", "All".
- Each filter shows its count. A filter that hides something is visible, with one control that removes all filters.

### Simulator: the reader changes values and sees the result

- First screen: the inputs in a panel on the left, and the result on the right. The result changes with each input.
- Group the inputs, and open only the groups that most people change. Give each field its unit, a normal value, and a short explanation.
- State the direct answer in a sentence above the charts. Say that the first values are an example.
- Show how sure the result is, and explain the method on the same page.

### Tool: the reader does a task many times

- First screen: the work itself. A short title, the main control, and the list. No introduction.
- Put items that need attention first, then the others. Keep the action on the same row as its item.
- Search and filters are above the list, and the count of results changes with them.
- If the items have dates, draw them on one scale with a line for today. The reader then sees what is late without reading each date.
- If the items are objects that people take, give each type one color and one simple line drawing or a photo. A list of only names and buttons looks unfinished. These colors are readable on the kit: `#2b61a3 #7a4795 #5c6a14 #9a5200 #1a7170`, and in the dark theme `#8db8ec #cfa3e6 #bccb6a #f0b26a #74cccb`. Some look alike to a person who sees colors differently, so write the type too.
- Offer a second grouping if the reader has a second question, such as "by person" beside "by date".
- A panel is never an empty form. At the start it shows the most urgent item with its action and the related items. The form opens from the action on an item and already knows the item. On a phone, open the panel in a `dialog`, not below the list. Offer the usual values as buttons.
- If a script builds a list again, put the keyboard focus back on the same control.
- After an action, change the row immediately, say what changed, and offer **Undo**. Ask for a confirmation only if undo is not possible.

### Collection: the reader looks for one thing

- First screen: the search or the groups, and the first items.
- Give each item the same fields in the same order. The name is the strongest field.
- Use a table or rows to compare, and tiles only if the image is what people look for.

### Instructions: the reader does steps

- First screen: what the reader has at the end, the time, and what they need.
- Then: numbered steps, one action in each step, with the expected result. Put a warning before its step, not after it.
- A person reads this on a phone with busy hands: large text and no hidden steps.

### Announcement: the reader decides to come, join, or try

- First screen: what, when, where, and the action. The signature has the most space here.
- Then: only what a person needs before they decide. A short page is better.

## Content and its form

| Content | Form |
| --- | --- |
| The same facts about several things | Table, `.scroll` around it |
| Name and value pairs about one thing | `dl.facts` |
| Items with an action | `ul.rows` |
| A choice between two to five views or levels | `.segments` |
| Categories that a reader can hide | `.chip`, with a count |
| A sequence | `ol`, or a timeline if the distance in time is important |
| A number that decides something | Large text in a sentence: "38 of the 60 minutes" |
| A trend or a comparison of amounts | A chart: read the guide `charts` |
| A warning that changes what the reader does | One sentence with `.warn`, at most one on each screen |
| Detail for a few readers | `details` |
| Two connected parts, one of them smaller | `.split`, the larger part first |

Do not use the same form for all sections. A page of only cards or only tables hides what is important. Also do not change the form without a reason: two sections with the same type of content look the same.

## States of a page that works

| State | Show |
| --- | --- |
| Empty | What will be here, and the control that adds the first item |
| No results | The words of the search, and a control that removes the filter |
| Loading | The place of the content, with the word "Loading" after one second |
| Error | What happened, what is still safe, and the action that repairs it, next to the control |
| Only reading | The content, and one sentence that says why the controls are absent |
| A lot of content | A name of 60 characters and 200 items must not break the page |

## Narrow screen

- One column, in the order of importance. The main action must be visible or one scroll away.
- A table with up to three columns stays a table. A larger table scrolls in `.scroll`, with the name in the first column, or becomes rows if people act on it.
- Buttons can use the full width. Text does not become smaller.

## Words

- Use the language of the user and the words that the reader knows. Do not name internal parts of the system.
- The title says something about the subject. "The team recommends 9 January" is a title. "Migration overview" is a label.
- A button says what happens: "Save changes", not "Submit". The message after it uses the same verb: "Changes saved".
- An error does not apologize and does not blame the reader.
- Write dates, numbers, and money in the format of the language.
- Do not invent facts, quotes, numbers, or logos to fill a layout. If the content is missing, leave the section out or mark the text clearly as an example.

## Before you publish

Read the page one time as the reader. Cover all but the first screen: is it sufficient to act? Remove one decoration that has no function. Then read the guide `check`.
