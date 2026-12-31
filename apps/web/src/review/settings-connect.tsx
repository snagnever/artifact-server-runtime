import {type ReactNode, useState} from "react";

import {PageHeader} from "@/components/product";
import {ButtonLink} from "@/components/ui/button";
import {t} from "@/language/language";
import {Text} from "@/language/text";

import {AdvancedSection} from "./advanced-section.tsx";
import {
  type CommandApp,
  type ConnectionCommands,
  connectionCommands,
  connectionPrompt,
  onThisComputer,
  serverNameInRequests,
} from "./connection-commands.ts";
import {type ConnectionState, ConnectionStatus, useAiConnections} from "./connection-status.tsx";
import {CopyField} from "./copy-field.tsx";
import "./settings-connect.css";

/** The commands and labels of these steps come from `docs/mcp-clients.md`. */
type Step = {
  readonly text: ReactNode;
  readonly copy?: {readonly label: string; readonly value: string};
  readonly control?: ReactNode;
};

interface AiApp {
  readonly id: string;
  readonly name: string;
  /** The app runs commands, so the person can ask it to connect itself. */
  readonly commands?: CommandApp;
  /** The server is on the computer of the person. An app without these steps cannot reach it. */
  readonly local?: readonly Step[];
  /** The server has a different computer, so the app uses its address. */
  readonly remote: (commands: ConnectionCommands) => readonly Step[];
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

/** The link of the app has the name and the address, and the app asks before it adds the server. */
function linkSteps(name: string, link: (commands: ConnectionCommands) => string): AiApp["remote"] {
  return (commands) => [
    {
      control: <ButtonLink href={link(commands)}>{t("Open {name}", {name})}</ButtonLink>,
      text: t("Open {name} with the server filled in, and confirm:", {name}),
    },
    {
      copy: {label: t("server address"), value: commands.address},
      text: t("If {name} does not open, add a server with this address in its MCP settings:", {name}),
    },
    {text: t("Sign in when the app asks.")},
  ];
}

function signInStep(value: string): Step {
  return {copy: {label: t("sign-in command"), value}, text: t("Then sign in:")};
}

/** Claude in the browser, on the computer, and on the phone has one list of connectors. */
function claudeSteps({address, claudeLink, name}: ConnectionCommands): readonly Step[] {
  const signIn = {text: t("Sign in when Claude asks. In a Team or Enterprise organization, an owner adds the connector first.")};
  if (claudeLink !== null) {
    return [
      {
        control: (
          <ButtonLink href={claudeLink} rel="noreferrer" target="_blank">
            {t("Open {name}", {name: "Claude"})}
          </ButtonLink>
        ),
        text: t("Open {name} with the server filled in, and confirm:", {name: "Claude"}),
      },
      signIn,
    ];
  }
  return [
    {
      text: (
        <Text
          message="In Claude, open {first}, then {second}, and select {third}."
          values={{first: named("Customize"), second: named("Connectors"), third: named("Add custom connector")}}
        />
      ),
    },
    {copy: {label: t("server name"), value: name}, text: t("Enter this name:")},
    {copy: {label: t("server address"), value: address}, text: t("Enter this address:")},
    {text: t("Sign in when Claude asks. Claude can use only a server with a public HTTPS address.")},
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
const aiApps = (local: boolean): readonly AiApp[] => [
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
    name: local ? "Claude Desktop" : "Claude",
    remote: claudeSteps,
  },
  {
    commands: "claude-code",
    id: "claude-code",
    local: connectSteps("claude", "Claude Code"),
    name: "Claude Code",
    remote: ({claudeCode}) => [
      {
        copy: {label: t("connection command"), value: claudeCode.install},
        text: t("Open a terminal on this computer, and run this command. It adds the connection and the skill:"),
      },
      signInStep(claudeCode.signIn),
      {text: t("Close {name} and open it again.", {name: "Claude Code"})},
    ],
  },
  {
    commands: "codex",
    id: "codex",
    local: connectSteps("codex", "Codex"),
    name: "Codex",
    remote: ({codex}) => [
      {
        copy: {label: t("connection command"), value: codex.add},
        text: t("Open a terminal on this computer, and run this command. It opens the browser to sign in:"),
      },
      {
        copy: {label: t("sign-in command"), value: codex.signIn},
        text: t("If the browser does not open, sign in with this command:"),
      },
    ],
  },
  {
    commands: "opencode",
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
    remote: ({opencode}) => [
      {copy: {label: t("connection command"), value: opencode.add}, text: terminalText()},
      signInStep(opencode.signIn),
    ],
  },
  {
    commands: "cursor",
    id: "cursor",
    local: connectSteps("cursor", "Cursor"),
    name: "Cursor",
    remote: linkSteps("Cursor", ({cursorLink}) => cursorLink),
  },
  {
    commands: "vscode",
    id: "vscode",
    local: connectSteps("vscode", "VS Code"),
    name: "VS Code",
    remote: linkSteps("VS Code", ({vscodeLink}) => vscodeLink),
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    remote: ({address, name}) => [
      {
        text: (
          <Text
            message="In ChatGPT, open {first}, select the plus button, and then {second}."
            values={{
              first: <a href="https://chatgpt.com/plugins" rel="noreferrer" target="_blank">{named("Plugins")}</a>,
              second: named("Add custom MCP server"),
            }}
          />
        ),
      },
      {copy: {label: t("server name"), value: name}, text: t("Enter this name:")},
      {copy: {label: t("server address"), value: address}, text: t("Enter this address:")},
      {text: t("Install the plugin, and sign in when ChatGPT asks.")},
    ],
  },
];

/** The AI apps that can use this server from the computer of the person. */
export function connectableApps(): readonly AiApp[] {
  const local = onThisComputer(window.location);
  return aiApps(local).filter((app) => !local || app.local !== undefined);
}

/** Show the steps for one AI app in Settings. */
export function ConnectScreen({administrator}: {readonly administrator: boolean}) {
  const connections = useAiConnections();
  return (
    <>
      <PageHeader
        description={t("Your AI can then publish pages here, change them, and read your comments.")}
        title={t("Connect your AI")}
      />
      <ConnectSteps administrator={administrator} connections={connections} />
    </>
  );
}

/** The steps for one AI app, with the other commands in Advanced. */
export function ConnectSteps({administrator, connections, firstApp = "claude-desktop"}: {
  readonly administrator: boolean;
  readonly connections: ConnectionState;
  /** The app that the person already chose. */
  readonly firstApp?: string | undefined;
}) {
  const [selectedId, setSelectedId] = useState(firstApp);
  const local = onThisComputer(window.location);
  const commands = connectionCommands(window.location.origin);
  const apps = connectableApps();
  const selected = apps.find(({id}) => id === selectedId);
  const steps = (local ? selected?.local : selected?.remote(commands)) ?? [];

  return (
    <div className="as-connect">
      <ConnectionStatus state={connections} />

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
        {steps.map(({control, copy, text}, index) => (
          // The steps of one app never change their order.
          // eslint-disable-next-line react/no-array-index-key
          <li key={index}>
            <span>{text}</span>
            {copy === undefined ? null : <CopyField format="code" {...copy} />}
            {control === undefined ? null : <div className="as-connect__control">{control}</div>}
          </li>
        ))}
        <li>
          <span>{t("Check the connection. Send this message to your AI:")}</span>
          <CopyField
            format="code"
            label={t("test message")}
            value={t("List my artifacts in {name}.", {name: serverNameInRequests()})}
          />
        </li>
      </ol>
      {selected?.commands === undefined ? null : (
        <section aria-labelledby="as-connect-prompt" className="as-connect__prompt" key={`${selected.id}-prompt`}>
          <h2 id="as-connect-prompt">{t("Or ask {name} to connect itself", {name: selected.name})}</h2>
          <p>{t("Send this text to {name}, and read each command before you permit it.", {name: selected.name})}</p>
          <CopyField
            action={t("Copy the text")}
            format="prompt"
            label={t("connection prompt")}
            value={connectionPrompt(selected.commands, local ? null : commands)}
          />
        </section>
      )}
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
            <CopyField format="code" label={t("MCP server address")} value={commands.address} />
          </ConnectItem>
          {local ? null : (
            <ConnectItem
              description={t("Use this command when Claude Code cannot install a plugin. It adds only the connection.")}
              title={t("Claude Code without the plugin")}
            >
              <CopyField
                format="code"
                label={t("Claude Code connection command")}
                value={commands.claudeCode.direct}
              />
            </ConnectItem>
          )}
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
              value="npx skills add snagnever/artifactlib"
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
