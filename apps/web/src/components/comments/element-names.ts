import {type PlainMessage, t} from "@/language/language";

/**
 * The names that the viewer gives to the parts of a page. A stored comment and
 * the viewer keep the English name, so only the text on the screen changes.
 */
const elementNames = {
  Article: "Article##a part of a page",
  Button: "Button##a part of a page",
  Caption: "Caption##a part of a page",
  Cell: "Cell##a part of a page",
  Code: "Code##a part of a page",
  Figure: "Figure##a part of a page",
  Footer: "Footer##a part of a page",
  Form: "Form##a part of a page",
  Header: "Header##a part of a page",
  "Header cell": "Header cell##a part of a page",
  Heading: "Heading##a part of a page",
  Illustration: "Illustration##a part of a page",
  Image: "Image##a part of a page",
  Input: "Input##a part of a page",
  Label: "Label##a part of a page",
  Link: "Link##a part of a page",
  List: "List##a part of a page",
  "List item": "List item##a part of a page",
  Main: "Main##a part of a page",
  Navigation: "Navigation##a part of a page",
  Paragraph: "Paragraph##a part of a page",
  Quote: "Quote##a part of a page",
  Row: "Row##a part of a page",
  Section: "Section##a part of a page",
  Sidebar: "Sidebar##a part of a page",
  Table: "Table##a part of a page",
  container: "Selected area",
} as const satisfies Record<string, PlainMessage>;

const isKnown = (name: string): name is keyof typeof elementNames =>
  Object.hasOwn(elementNames, name);

/** The name of a part of a page in the language of the person. */
export function elementName(name: string): string {
  return isKnown(name) ? t(elementNames[name]) : name;
}

/** Each text that the viewer shows over a page, by its English text. */
export function viewerNames() {
  // The viewer puts the number in the text.
  const number = "{number}";
  return {
    ...Object.fromEntries(Object.keys(elementNames).map((name) => [name, elementName(name)])),
    "Comment {number}": t("Comment {number}", {number}),
    "Comments here": t("Comments here"),
    "{number} comments here": t("{number} comments here", {number}),
  };
}
