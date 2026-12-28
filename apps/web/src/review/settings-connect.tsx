import {type ReactNode, useState} from "react";

import {PageHeader} from "@/components/product";
import {ButtonLink} from "@/components/ui/button";
import {t} from "@/language/language";
import {Text} from "@/language/text";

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

/** The name of a button or a menu in the app of another company, in its own words. */
function named(name: string): ReactNode {
  return <strong>{name}</strong>;
}

function terminalText(): string {
  return t("Open a terminal on this computer, and run this command:");
}

function connectSteps(client: string, name: string): readonly Step[] {
  return [
    {copy: {label: t("connection command"), value: `artifactserver connect ${client}`}, text: terminalText()},
    {text: t("Close {name} and open it again.", {name})},
  ];
}

function addressSteps(name: string): AiApp["remote"] {
  return (address) => [
    {
      copy: {label: t("server address"), value: address},
      text: t("In {name}, open the MCP settings and add a server with this address:", {name}),
    },
    {text: t("Sign in when the app asks.")},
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

/** The steps are made at each render, because the language can change. */
const aiApps = (): readonly AiApp[] => [
  {
    id: "claude-desktop",
    local: [
      {
        copy: {label: t("path command"), value: "which node artifactserver"},
        text: t("Open a terminal on this computer, and run this command. It shows two paths:"),
      },
      {
        text: (
          <Text
            message="In Claude Desktop, open {first}, then {second}, and select {third}."
            values={{first: named("Settings"), second: named("Developer"), third: named("Edit Config")}}
          />
        ),
      },
      {
        copy: {label: t("Claude Desktop configuration"), value: desktopConfiguration},
        text: t("Put this text in the file, and replace the two paths with the paths from step 1. If the file has other servers, add only the part of artifact-server:"),
      },
      {text: t("Quit Claude Desktop completely, and open it again.")},
    ],
    name: "Claude Desktop",
    remote: (address) => [
      {
        text: (
          <Text
            message="In Claude Desktop, open {first}, then {second}, and select {third}."
            values={{first: named("Customize"), second: named("Connectors"), third: named("Add custom connector")}}
          />
        ),
      },
      {copy: {label: t("server address"), value: address}, text: t("Enter this address:")},
      {text: t("Sign in when Claude asks. Claude can use only a server with a public HTTPS address.")},
    ],
  },
  {
    id: "claude-code",
    local: connectSteps("claude", "Claude Code"),
    name: "Claude Code",
    remote: (address) => [
      {
        copy: {
          label: t("connection command"),
          value: `claude mcp add --scope user --transport http artifact-server ${address}`,
        },
        text: terminalText(),
      },
      {
        text: (
          <Text
            message="Start Claude Code, enter {command}, and select artifact-server to sign in."
            values={{command: <code>/mcp</code>}}
          />
        ),
      },
    ],
  },
  {
    id: "codex",
    local: connectSteps("codex", "Codex"),
    name: "Codex",
    remote: (address) => [
      {
        copy: {
          label: t("connection command"),
          value: `codex mcp add artifact-server --url ${address}`,
        },
        text: terminalText(),
      },
      {copy: {label: t("sign-in command"), value: "codex mcp login artifact-server"}, text: t("Then sign in:")},
    ],
  },
  {
    id: "opencode",
    local: [
      {
        copy: {
          label: t("connection command"),
          value: "opencode mcp add artifact-server -- artifactserver mcp",
        },
        text: terminalText(),
      },
      {text: t("Close {name} and open it again.", {name: "OpenCode"})},
    ],
    name: "OpenCode",
    remote: (address) => [
      {
        copy: {
          label: t("connection command"),
          value: `opencode mcp add artifact-server --url ${address}`,
        },
        text: terminalText(),
      },
      {copy: {label: t("sign-in command"), value: "opencode mcp auth artifact-server"}, text: t("Then sign in:")},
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
  const apps = aiApps();
  const selected = apps.find(({id}) => id === selectedId);
  const steps = selected === undefined ? [] : local ? selected.local : selected.remote(address);

  return (
    <div className="as-connect">
      <PageHeader
        description={t("Your AI can then publish pages here, change them, and read your comments.")}
        title={t("Connect your AI")}
      />

      <fieldset className="as-connect__apps">
        <legend>{t("Which app do you use?")}</legend>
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

      <ol aria-label={t("Steps")} className="as-connect__steps" key={selectedId}>
        {steps.map(({copy, text}, index) => (
          // The steps of one app never change their order.
          // eslint-disable-next-line react/no-array-index-key
          <li key={index}>
            <span>{text}</span>
            {copy === undefined ? null : <CopyField format="code" {...copy} />}
          </li>
        ))}
        <li>
          <span>{t("Check the connection. Send this message to your AI:")}</span>
          <CopyField format="code" label={t("test message")} value={t("List my artifacts in Artifact Server.")} />
        </li>
      </ol>
      {local ? null : (
        <p className="as-connect__note">
          {t("If the app does not open a sign-in page, it needs an API key.")}{" "}
          {administrator
            ? <a href="/review/settings/api-keys">{t("Issue an API key")}</a>
            : t("Ask an administrator for one.")}
          {" "}{t("Never paste a key into a chat.")}
        </p>
      )}

      <AdvancedSection>
        <div className="as-connect__advanced">
          <ConnectItem
            description={t("The address for each app that uses MCP over HTTP.")}
            title={t("Server address")}
          >
            <CopyField format="code" label={t("MCP server address")} value={address} />
          </ConnectItem>
          <ConnectItem
            description={t("This command finds Codex, Claude Code, Cursor, or VS Code on the computer of the server, changes its configuration, and checks the connection.")}
            title={t("Find the app automatically")}
          >
            <CopyField format="code" label={t("local connection command")} value="artifactserver connect" />
          </ConnectItem>
          <ConnectItem
            description={(
              <Text
                message="This command examines the server and the connection, and changes nothing. To remove a connection, run {command}."
                values={{command: <code>artifactserver disconnect</code>}}
              />
            )}
            title={t("Find a problem")}
          >
            <CopyField format="code" label={t("connection check command")} value="artifactserver doctor" />
          </ConnectItem>
          <ConnectItem
            description={t("The optional skill teaches an agent to use MCP for the data of the server and the command line for files on its computer.")}
            title={t("Agent skill")}
          >
            <CopyField
              format="code"
              label={t("skill installation command")}
              value="npx skills add plannotator/artifact-server"
            />
          </ConnectItem>
          {administrator ? (
            <ConnectItem
              description={t("An app that cannot sign in with the browser uses a key.")}
              title={t("API keys")}
            >
              <ButtonLink className="justify-self-start" href="/review/settings/api-keys" size="xs" variant="outline">
                {t("Manage API keys")}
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
