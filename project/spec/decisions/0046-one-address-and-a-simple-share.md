# 0046: An artifact has one address, and Review shows three controls

**Status:** Accepted
**Date:** December 27, 2026

Adds AUTH-045. Changes PUB-013, MCP-015, CMT-015, and CMT-017. Extends
[decision 0045](./0045-interact-default-and-current-version-links.md). The contracts
are in the [comments spec](../artifact-comments-spec.md#exact-version-sharing) and
the [runtime spec](../artifact-runtime-spec.md#public-viewer).

## Decision

1. `/artifacts/:artifactId` is the one address of an artifact. A signed-in person
   who can see the artifact goes to Review, also when the artifact has a public
   link. Each other person gets the page of a public artifact. A browser that gets
   neither goes to Review, where the person can sign in.
2. `links.review` and `links.artifact` have this address in each publication
   result. An agent gives the user only `links.artifact`.
3. **Share** shows who can open the artifact and one button, **Copy link**. Each
   other option is in **Advanced**.
4. The full-screen view has three controls: **Comment** with the number of open
   comments, **Share**, and a **More** menu.
5. An artifact that a person opens from the catalog opens in the center, and the
   panels stay around it. On a phone it opens in the full-screen view. (Changed on
   December 27, 2026.)

## Why

Before this change, a person selected one of three links before they shared a page.
The correct choice depended on the access setting and on the recipient. The server
knows both, so the server makes the choice.

Most people use the page, comment on it, or share it. Files, versions, downloads,
and access for agents stay available, one step further.

## Recorded decisions

### The two names stay in the results

Installed skills and programs read `links.review`. The name stays and has the same
address as `links.artifact`. The instructions name only `links.artifact`.

### An answer does not say whether an artifact exists

A browser without access gets the same redirect for a private artifact and for an
unknown one. Review then shows one message for both. A program that does not accept
`text/html` gets the errors from before this change.

### A person without a session sees only the page

A member without a session who opens a public artifact gets the page without the
controls of Review. The server cannot know that this person is a member.
`/review/:artifactId` keeps its behavior (AUTH-036).

### A new access setting needs the button

The arrow keys change a closed select in some browsers. A change that takes effect
at once could make a private page public by accident. The button of Share therefore
saves the selection, and then copies the link.

### The exit from the full-screen view is in the menu

**All artifacts** in the **More** menu closes the full-screen view and opens the
catalog. The key F and Escape also close the view. If a person hides the bar, one
button that shows it again stays visible.

### One icon of the bar repeats the theme of the menu

Added on December 27, 2026. The bar also has one icon for the theme, which stays in
the **More** menu. An icon that hides the bar was tried and removed. In Review with its
panels, a close icon goes back to the full-screen view.

### On a narrow screen the bar is compact and leaves during a scroll

Added on December 27, 2026. The bar had the full width of a phone and two lines on a
screen of less than 298 px. It now shows only icons in one row of 188 px. The row is on
the page, so it leaves while the person reads forward, and one button stays. The theme
stays in the **More** menu. The number of comments stays visible when it is zero,
because it also opens the resolved comments. One button with a menu for everything was
the other option, but a comment then needs two taps.

### The catalog keeps the panels around the artifact

Changed on December 27, 2026. At first the catalog opened each artifact in the
full-screen view. A person who looks through several artifacts then lost the catalog
after each selection. The link of an artifact still opens the full-screen view, because
that person came for one page. On a phone the catalog covers the page, so no panel can
stay next to the artifact.
