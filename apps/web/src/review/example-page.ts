import {currentLanguage, t} from "../language/language.ts";

import {serverNameInRequests} from "./connection-commands.ts";

/** The tag that finds the example of a person again. A person can remove it. */
export const exampleTag = "artifact-lib-example";

/** What the example asks for: a bag that its people change, and the guide of each person. */
export const exampleDeclaration = {
  capabilities: {interface: {hide: []}},
  data: {collections: {bag: {read: "member", write: "member"}}, personal: true},
  version: 2,
} as const;

const escapes: ReadonlyMap<string, string> = new Map([
  ["&", "&amp;"], ["<", "&lt;"], [">", "&gt;"], ['"', "&quot;"],
]);

/** The requests that a person copies to an AI for the first page. */
export function firstRequests(): readonly string[] {
  const name = serverNameInRequests();
  return [
    t("Create a page in {name} where my team votes on lunch for Friday.", {name}),
    t("Turn this spreadsheet into a dashboard in {name}, with a filter by month.", {name}),
    t("Create the to-do list of our move in {name}, so that the family can mark what is done.", {name}),
  ];
}

/** The name of the example, which the request to the AI also uses. */
export function exampleName(): string {
  return t("A weekend in Paraty");
}

/** The first items of the bag. The start screen shows them too. */
export function exampleItems(): readonly string[] {
  return [t("Sunscreen"), t("Shoes for wet stones"), t("Snorkel"), t("Portable speaker")];
}

/** The texts that the elements of the template show. */
function elementTexts() {
  return {
    add: t("Add"),
    aisAction: t("See both at work"),
    aisText: t("Claude starts and Codex continues. You change the AI, and the link stays the same."),
    aisTitle: t("Two AIs, one page"),
    bag: t("The bag of the group"),
    commentAction: t("See an answer to a comment"),
    commentText: t("Mention an AI in a comment, such as @claude or @codex, and ask it to answer. It replies there and changes the page."),
    commentTitle: t("A comment becomes a change"),
    connect: t("Connect AI"),
    copyRequest: t("Copy request"),
    day: t("Day"),
    demonstration: t("This is a demonstration. Nothing was saved."),
    description: t("An example plan with the bag of the group. The page also shows what an artifact does in Artifact Lib."),
    friday: t("Friday"),
    groupAction: t("See Bia mark items"),
    groupText: t("Mark an item. The page keeps the mark, and shows at once what the others mark."),
    groupTitle: t("The group uses it together"),
    guide: t("See what this page does"),
    guideLead: t("Choose a function to see the page change."),
    newItem: t("New item"),
    newItemExample: t("Deck of cards"),
    ownAction: t("See the comparison"),
    ownText: t("Your pages stay in your workspace, with your colors and your logo. The code is open and also runs on your own server."),
    ownTitle: t("The space is yours"),
    saturday: t("Saturday"),
    scene: t("A street in the old town of Paraty, with white houses, colored doors, and the tide on the stones"),
    sunday: t("Sunday"),
    title: exampleName(),
    undo: t("Undo"),
  };
}

/** The texts that the script of the page shows. */
function scriptTexts() {
  return {
    byYourAi: t("from your AI"),
    copied: t("Copied"),
    copyByHand: t("Select and copy the text"),
    copyRequest: t("Copy request"),
    days: [
      {
        name: t("Friday"),
        plan: [
          {note: t("In the center, near everything"), time: "18:00", title: t("Arrival at the guest house")},
          {note: t("A table outside, if it does not rain"), time: "20:00", title: t("Dinner in the old town")},
        ],
      },
      {
        name: t("Saturday"),
        plan: [
          {note: t("Take water and sunscreen"), time: "09:00", title: t("Boat to Saco do Mamanguá")},
          {note: t("Fish of the day to share"), time: "14:00", title: t("Lunch on the beach")},
          {note: t("At high tide, the water enters the streets"), time: "17:30", title: t("Walk on the stone streets")},
        ],
      },
      {
        name: t("Sunday"),
        plan: [
          {note: t("Natural pool of Cachadaço"), time: "08:30", title: t("Short trail in Trindade")},
          {note: t("Cachaça from a distillery of the town"), time: "12:30", title: t("Coffee and shopping")},
          {note: t("Leave before the traffic of the afternoon"), time: "15:00", title: t("The road home")},
        ],
      },
    ],
    demonstrations: {
      comment: {
        answer: t("I changed the boat for the Casa da Cultura. The boat stays for the next sunny day."),
        author: "Codex",
        change: {note: t("An exhibition about the town, a short walk away"), title: "Casa da Cultura"},
        question: t("@codex what if it rains on Saturday?"),
        you: t("You"),
      },
      items: [
        {author: t("from {name}", {name: "Claude"}), name: t("Raincoat")},
        {author: t("from {name}", {name: "Codex"}), name: t("Waterproof bag for the phone")},
      ],
      marked: t("marked by Bia"),
    },
    end: {
      ask: {
        request: t("In the artifact “{name}” of {server}, add three items to the bag for a rainy day.", {
          name: exampleName(),
          server: serverNameInRequests(),
        }),
        text: t("Send this request, and look at the bag:"),
        title: t("Now with your AI"),
      },
      connect: {
        text: t("Connect it once, and ask for the first change."),
        title: t("Now with your AI"),
      },
      own: {
        request: firstRequests()[0],
        text: t("Describe to your AI a page that you need. It publishes the page here and gives you a link."),
        title: t("Now make your own"),
      },
    },
    items: exampleItems(),
    problems: {
      access_denied: t("Sign in to change the bag."),
      consent_required: t("Allow the saved data to use the bag."),
      failed: t("The last change was not saved. Try again."),
      unavailable: t("Open the page with the link of the artifact to use the bag."),
    },
  };
}

/** Make the example from its two files, in the language of the person. */
export function examplePage({scene, template}: {
  readonly scene: string;
  readonly template: string;
}): string {
  const script = JSON.stringify(scriptTexts()).replaceAll("<", String.raw`\u003c`);
  const values = new Map<string, string>([
    ["language", currentLanguage()],
    ["picture", scene],
    ["texts", script],
    ...Object.entries(elementTexts()).map(([name, text]): [string, string] =>
      [name, text.replaceAll(/[&<>"]/gu, (character) => escapes.get(character) ?? character)]),
  ]);
  return template.replaceAll(/\{\{(\w+)\}\}/gu, (_match: string, name: string) => {
    const value = values.get(name);
    if (value === undefined) throw new Error(`The example has no text for ${name}.`);
    return value;
  });
}
