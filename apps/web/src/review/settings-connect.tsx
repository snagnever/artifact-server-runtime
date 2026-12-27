import {type ReactNode, useState} from "react";

import {PageHeader} from "@/components/product";
import {ButtonLink} from "@/components/ui/button";
import {AdvancedSection} from "./advanced-section.tsx";
import {CopyField} from "./copy-field.tsx";

/** The commands and labels of these steps come from `docs/mcp-clients.md`. */
type Step = {
  readonly text: ReactNode;
  readonly copy?: {readonly label: string; readonly value: string};
};

interface AiApp {
  readonly id: string;
  readonly name: string;
  /** The server is on the computer of the person. */
  readonly local: readonly Step[];
  /** The server has a different computer, so the app uses its address. */
  readonly remote: (address: string) => readonly Step[];
}

const terminal = "Open a terminal on this computer, and run this command:";

function connectSteps(client: string, name: string): readonly Step[] {
  return [
    {copy: {label: "connection command", value: `artifactserver connect ${client}`}, text: terminal},
    {text: `Close ${name} and open it again.`},
  ];
}

function addressSteps(name: string): AiApp["remote"] {
  return (address) => [
    {
      copy: {label: "server address", value: address},
      text: `In ${name}, open the MCP settings and add a server with this address:`,
    },
    {text: "Sign in when the app asks."},
  ];
}

const desktopConfiguration = `{
  "mcpServers": {
    "artifact-server": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/artifactserver", "mcp"]
    }
  }
}`;

const apps: readonly AiApp[] = [
  {
    id: "claude-desktop",
    local: [
      {
        copy: {label: "path command", value: "which node artifactserver"},
        text: "Open a terminal on this computer, and run this command. It shows two paths:",
      },
      {
        text: (
          <>
            In Claude Desktop, open <strong>Settings</strong>, then <strong>Developer</strong>, and
            select <strong>Edit Config</strong>.
          </>
        ),
      },
      {
        copy: {label: "Claude Desktop configuration", value: desktopConfiguration},
        text: "Put this text in the file, and replace the two paths with the paths from step 1. If the file has other servers, add only the part of artifact-server:",
      },
      {text: "Quit Claude Desktop completely, and open it again."},
    ],
    name: "Claude Desktop",
    remote: (address) => [
      {
        text: (
          <>
            In Claude Desktop, open <strong>Customize</strong>, then <strong>Connectors</strong>, and
            select <strong>Add custom connector</strong>.
          </>
        ),
      },
      {copy: {label: "server address", value: address}, text: "Enter this address:"},
      {text: "Sign in when Claude asks. Claude can use only a server with a public HTTPS address."},
    ],
  },
  {
    id: "claude-code",
    local: connectSteps("claude", "Claude Code"),
    name: "Claude Code",
    remote: (address) => [
      {
        copy: {
          label: "connection command",
          value: `claude mcp add --scope user --transport http artifact-server ${address}`,
        },
        text: terminal,
      },
      {text: <>Start Claude Code, enter <code>/mcp</code>, and select artifact-server to sign in.</>},
    ],
  },
  {
    id: "codex",
    local: connectSteps("codex", "Codex"),
    name: "Codex",
    remote: (address) => [
      {
        copy: {
          label: "connection command",
          value: `codex mcp add artifact-server --url ${address}`,
        },
        text: terminal,
      },
      {copy: {label: "sign-in command", value: "codex mcp login artifact-server"}, text: "Then sign in:"},
    ],
  },
  {
    id: "opencode",
    local: [
      {
        copy: {
          label: "connection command",
          value: "opencode mcp add artifact-server -- artifactserver mcp",
        },
        text: terminal,
      },
      {text: "Close OpenCode and open it again."},
    ],
    name: "OpenCode",
    remote: (address) => [
      {
        copy: {
          label: "connection command",
          value: `opencode mcp add artifact-server --url ${address}`,
        },
        text: terminal,
      },
      {copy: {label: "sign-in command", value: "opencode mcp auth artifact-server"}, text: "Then sign in:"},
    ],
  },
  {
    id: "cursor",
    local: connectSteps("cursor", "Cursor"),
    name: "Cursor",
    remote: addressSteps("Cursor"),
  },
  {
    id: "vscode",
    local: connectSteps("vscode", "VS Code"),
    name: "VS Code",
    remote: addressSteps("VS Code"),
  },
];

/** `artifactserver start` serves only the computer of the person. */
function onThisComputer(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost")
    || hostname === "[::1]" || hostname.startsWith("127.");
}

/** Show the steps for one AI app, and keep the other commands in Advanced. */
export function ConnectScreen({administrator}: {readonly administrator: boolean}) {
  const [selectedId, setSelectedId] = useState("claude-desktop");
  const address = `${window.location.origin}/mcp`;
  const local = onThisComputer(window.location.hostname);
  const selected = apps.find(({id}) => id === selectedId);
  const steps = selected === undefined ? [] : local ? selected.local : selected.remote(address);

  return (
    <div className="as-connect">
      <PageHeader
        description="Your AI can then publish pages here, change them, and read your comments."
        title="Connect your AI"
      />

      <fieldset className="as-connect__apps">
        <legend>Which app do you use?</legend>
        {apps.map(({id, name}) => (
          <label key={id}>
            <input
              checked={id === selectedId}
              name="ai-app"
              onChange={() => setSelectedId(id)}
              type="radio"
              value={id}
            />
            {name}
          </label>
        ))}
      </fieldset>

      <ol aria-label="Steps" className="as-connect__steps" key={selectedId}>
        {steps.map(({copy, text}, index) => (
          // The steps of one app never change their order.
          // eslint-disable-next-line react/no-array-index-key
          <li key={index}>
            <span>{text}</span>
            {copy === undefined ? null : <CopyField format="code" {...copy} />}
          </li>
        ))}
        <li>
          <span>Check the connection. Send this message to your AI:</span>
          <CopyField format="code" label="test message" value="List my artifacts in Artifact Server." />
        </li>
      </ol>
      {local ? null : (
        <p className="as-connect__note">
          If the app does not open a sign-in page, it needs an API key.{" "}
          {administrator
            ? <a href="/review/settings/api-keys">Issue an API key</a>
            : "Ask an administrator for one."}
          {" "}Never paste a key into a chat.
        </p>
      )}

      <AdvancedSection>
        <div className="as-connect__advanced">
          <ConnectItem
            description="The address for each app that uses MCP over HTTP."
            title="Server address"
          >
            <CopyField format="code" label="MCP server address" value={address} />
          </ConnectItem>
          <ConnectItem
            description="This command finds Codex, Claude Code, Cursor, or VS Code on the computer of the server, changes its configuration, and checks the connection."
            title="Find the app automatically"
          >
            <CopyField format="code" label="local connection command" value="artifactserver connect" />
          </ConnectItem>
          <ConnectItem
            description={(
              <>
                This command examines the server and the connection, and changes nothing. To remove a
                connection, run <code>artifactserver disconnect</code>.
              </>
            )}
            title="Find a problem"
          >
            <CopyField format="code" label="connection check command" value="artifactserver doctor" />
          </ConnectItem>
          <ConnectItem
            description="The optional skill teaches an agent to use MCP for the data of the server and the command line for files on its computer."
            title="Agent skill"
          >
            <CopyField
              format="code"
              label="skill installation command"
              value="npx skills add plannotator/artifact-server"
            />
          </ConnectItem>
          {administrator ? (
            <ConnectItem
              description="An app that cannot sign in with the browser uses a key."
              title="API keys"
            >
              <ButtonLink className="justify-self-start" href="/review/settings/api-keys" size="xs" variant="outline">
                Manage API keys
              </ButtonLink>
            </ConnectItem>
          ) : null}
        </div>
      </AdvancedSection>
    </div>
  );
}

function ConnectItem({children, description, title}: {
  readonly children: ReactNode;
  readonly description: ReactNode;
  readonly title: string;
}) {
  return (
    <section>
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </section>
  );
}
