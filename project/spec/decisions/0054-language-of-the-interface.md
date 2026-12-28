# 0054: The interface has three languages, and the English text is the key

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-014. The contract is in the
[single-application administration spec](../single-application-administration-spec.md#language-of-the-interface).

## Decision

1. Review, Settings, the public viewer, and the page of a refused sign-in have
   English, Spanish, and Brazilian Portuguese.
2. The language of the browser is the first choice. A person can choose another
   language in Settings, for that browser.
3. `apps/web/src/language` has the translations. The key of each text is its
   English text.
4. Texts for agents stay in English.

## Why

The people who open an artifact do not all read English. Each text was in the code of
its component, in English only.

## Recorded decisions

### The English text is the key, and the types find a missing translation

A component keeps a text that a person can read: `t("Copy link")`. A key such as
`share.copy` would need a second file for English. TypeScript refuses a text that
`pt.ts` does not have, a translation that `es.ts` does not have, and a call without a
value that the text needs. A test finds a translation that the interface does not use
any more.

### No library

The interface needs values in a text, one form for 1 and one form for the other
numbers, and a change without a reload. These functions are about 200 lines. A library
such as i18next adds a package to each page, and its keys need a tool to find missing
translations.

### A note separates two meanings

English uses "Review" for a button and for a group of permissions. The key of the
second text is `Review##a group of permissions`. Only a translator sees the note.

### A sentence stays complete

The order of words is different in each language. A text has names in braces for its
values, also for a link or a name in bold. Code does not join parts of a sentence.

### The choice stays in the browser

The theme has the same rule. A choice in the account needs a migration in three
databases and does not help the public viewer, which has no account.

### The server keeps its English explanations

Agents and the command line read the same explanations. The browser translates the
exact text or the error code. English shows the text of the server, because it can say
more than the error code.

### Names stay the same

"Review", "Artifact Server", names of apps, and the buttons of Claude Desktop in the
steps of **Connect your AI** keep their English names.
