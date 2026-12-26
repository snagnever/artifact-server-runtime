# 0044: The local test of a page runs the rules of the server in the browser

**Status:** Accepted
**Date:** December 26, 2026

Recorded as RTM-026. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#local-test-of-a-page).

## Decision

The server offers one more public script, `/page-test.js`. In a test, it takes
the place of the page script and answers each request in the page itself. The
build puts the code of the server for the declaration, the access levels, the
query, and the merge in this script.

## Why

An agent that writes a page usually has no session in Review. The address of
`artifact_open` shows the page without documents. The agent therefore finds a
wrong access level or an unhandled refusal only after a person uses the page.

A second implementation of the rules would become different from the server. One
acceptance test sends the same requests in Review and in the local test and
compares each result.

We did not adopt these alternatives:

- **A test mode of the published page.** An address that shows simulated answers
  on a content host could deceive a person who gets this address.
- **A test installation of the server.** It gives exact results, but it needs a
  session, a publication for each change, and a way to answer the confirmations.
- **A description of a simulated object in the guide.** Each agent would write
  its own version of the rules.

## Limits

- The script has approximately 800 KB, because it contains the schema library of
  the server. Only an agent loads it.
- The build replaces two functions of Node.js. The hashes of the test are not
  cryptographic, because the rules only compare them with each other.
