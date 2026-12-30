<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/artifact-lib-logo-dark.svg">
  <img src="./docs/assets/artifact-lib-logo-light.svg" alt="Artifact Lib" width="360">
</picture>

# Artifact Lib

**A server of your own for the pages that AI agents make. The pages can keep data.**

Ask Claude Code, Codex, or another agent for a poll, a checklist, a report, or a prototype. The agent publishes the page to your server and gives you one link. Other people open the page, use it, and comment on it. The agent reads the comments and the data, and publishes the next version at the same link.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/review-poll-dark.png">
  <img src="./docs/assets/review-poll-light.png" alt="A poll in Artifact Lib. The list of artifacts is on the left, the poll with its votes is in the center, and a comment is on the right.">
</picture>

> [!NOTE]
> Artifact Lib is an independent fork of [Artifact Server](https://github.com/plannotator/artifact-server), by backnotprop and the Plannotator team. They do not maintain or endorse this fork. To learn about the original project, read the [original README](https://github.com/plannotator/artifact-server/blob/main/README.md).

## What is different from Artifact Server

Artifact Server publishes, versions, and reviews finished pages. Artifact Lib keeps all of that and adds functions in these areas. The comparison is with commit [`d7ba3ba`](https://github.com/plannotator/artifact-server/tree/d7ba3ba7d893c4067d03de07ab4c4ae218e0b2d6) of the original, where this fork starts.

| Area | What Artifact Lib adds |
| --- | --- |
| **Data in a page** | A page keeps shared and personal JSON documents, with access rules, queries, and live updates. |
| **Functions for a page** | With the permission of each person, a page can store files, show who is present, propose a comment, publish a new version, use the camera or the microphone, and ask a question to your agent. |
| **Tools for agents** | Through MCP, an agent publishes and edits text files directly, reads and copies published files, reads and writes the shared data, and waits for new comments. |
| **Design guides** | An agent can read guides about layout, themes, charts, and diagrams before it writes a page. |
| **Organization** | Search, folders, pins, and templates. |
| **Sources** | The script that creates a page stays in a private area next to it, for the next update. |
| **Interface** | A shorter way to share, technical options in **Advanced**, a choice of light or dark, eight themes with a brand color and a logo for each workspace, access statistics, and text in English, Spanish, and Portuguese. |

[NOTICE.md](./NOTICE.md) has the start of the fork and the summary of its changes.

These parts come from Artifact Server: versions at one link, comments on an exact place, comparison of versions, sign-in for a team, public links, isolation of each page, Git history, the command line, and the deployment packages.

## Start on your computer

You need Node.js 24.12 or newer and pnpm 10.34.3.

```sh
git clone https://github.com/snagnever/artifactlib.git
cd artifactlib
pnpm install
pnpm build
pnpm artifactserver connect
```

The last command connects a supported agent on your computer: Claude Code, Codex, Cursor, or VS Code. If you have more than one, add its name, for example `connect claude`. The connection starts the local server when the agent needs it. For OpenCode and Claude Desktop, see [Connect each AI app](./docs/mcp-clients.md).

Then ask your agent:

```text
Make a poll about where we have lunch on Friday, and publish it in Artifact Server.
```

The agent answers with the link of the page.

> [!IMPORTANT]
> The command `artifactserver`, the MCP server, the environment variables, and most guides keep the name Artifact Server. Use that name when you speak to an agent.

To open the interface without an agent, run `pnpm dev` and open the address that it prints.

## A page that keeps data

A page loads one script and then reads and writes documents. It has no server code and no credential.

```html
<script src="/.artifactserver/runtime.js"></script>
<script type="module">
  const {shared, whoami} = window.artifactServer.data;
  const {visitorId} = await whoami();

  await shared("votes").set(visitorId, {choice: "pizza"});
  const {documents} = await shared("votes").list();
</script>
```

The agent declares which collections exist, who can read them, and who can write in them. Each person allows the use of data one time. See the [complete poll](./skills/artifact-server/assets/poll/index.html) and the guide [Page data](./docs/page-data.md).

## Install it for a team

| Place | Storage | Guide |
| --- | --- | --- |
| One server with Docker Compose | SQLite and files | [Compose](./packaging/compose/README.md) |
| Docker Compose with external storage | PostgreSQL and S3 | [Compose](./packaging/compose/README.md) |
| Cloudflare | D1 and R2 | [Cloudflare](./deploy/cloudflare/README.md) |
| Kubernetes | PostgreSQL and object storage | [Helm](./packaging/helm/artifact-server/README.md) |
| AWS | RDS and S3 | [AWS](./deploy/pulumi/aws/README.md) |
| Google Cloud | Cloud SQL and Cloud Storage | [Google Cloud](./deploy/pulumi/gcp/README.md) |

Read [Deployment](./docs/deployment.md) first. It explains sign-in, the two domains that a server needs, and backups.

## Know this before you use it

- **There is no release yet.** Build the package or the container image from the source, with `pnpm package:local` or `pnpm package:oci`. A release of Artifact Server does not have the functions of this fork.
- **The additions have no test on a live cloud deployment.** Automatic tests cover them on a local installation, and the page data also on PostgreSQL and D1. The records of live deployments in this repository come from the original project.
- **One installation is for one team.** It is not a public service where anyone can create an account. See [the open part and the commercial part](#the-open-part-and-the-commercial-part).
- **On your computer, there is no sign-in.** Each person who uses that computer is the owner of the local server.
- **A page is code.** Each page runs isolated from the application. A page can load scripts and fonts from a [list of public hosts](./docs/page-data.md#public-hosts-for-code-and-fonts), so allow the use of data only for a page that you trust.

To report a security problem, read [SECURITY.md](./SECURITY.md).

## The open part and the commercial part

This repository is the complete product for one person or one company, on your computer, on an internal network, or in your cloud. It has no function that asks for a paid license.

A service for many separate customers is a commercial product, with one account for many workspaces, sign-up, and billing. Its code is not in this repository. [Decision 0076](./project/spec/decisions/0076-open-and-commercial-parts.md) says which function goes where.

## Documentation

- [All guides](./docs/README.md)
- [Connect agents with MCP](./docs/mcp.md)
- [Page data](./docs/page-data.md) and [how to operate it](./docs/page-data-operations.md)
- [Review, comments, and sharing](./docs/review-mode.md)
- [Command line](./docs/cli.md)
- [Specifications and decisions](./project/README.md)

To change the code, start with [CONTRIBUTING.md](./CONTRIBUTING.md).

## Credits

[Artifact Server](https://github.com/plannotator/artifact-server) is the work of [backnotprop](https://github.com/backnotprop), the [Plannotator](https://github.com/backnotprop/plannotator) team, and [its contributors](https://github.com/plannotator/artifact-server/graphs/contributors). Artifact Lib exists because they published it as open source. The Git history of this repository keeps each of their commits with its author.

Send problems with Artifact Lib to this repository, not to them. For the original product, go to [artifactserver.com](https://artifactserver.com).

Some design guides contain text adapted from Anthropic. Their [notice](./skills/artifact-design/NOTICE.md) lists each source.

## License

Artifact Lib has the same two licenses as Artifact Server. You can choose the [MIT License](./LICENSE-MIT) or the [Apache License, Version 2.0](./LICENSE-APACHE).

The original work is © 2026 backnotprop. A contribution to this repository has both licenses, unless its author says otherwise.
