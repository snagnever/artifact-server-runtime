import {
  defineRailway,
  github,
  preserve,
  project,
  service,
  volume,
} from "railway/iac";

const applicationHost = "app.artifactlib.com";
const contentDomain = "artifactlib.page";
const port = 8787;
// Railway and the volume must use the same region.
const region = "us-east4-eqdc4a";
const volumePath = "/var/lib/artifact-server";
const dataDirectory = `${volumePath}/data`;

// The first start creates the installation. Later starts find installation.json
// and only start the server.
const startCommand = `/bin/sh -c "[ -f ${dataDirectory}/installation.json ] || node dist/cli/main.js init --admin-email $ADMIN_EMAIL --data ${dataDirectory}; exec node dist/cli/main.js start-compact --data ${dataDirectory} --host 0.0.0.0 --port ${port}"`;

// Private values come from the shell that runs the CLI. Without a value in the
// shell, Railway keeps the value that it already has.
const privateValue = (name: string, options: {isSealed?: boolean} = {}) => {
  const value = process.env[name];
  return value === undefined || value === "" ? preserve() : {value, ...options};
};

export default defineRailway(() => {
  const data = volume("artifact-server-data", {region, sizeMB: 5000});

  const artifactServer = service("artifact-server", {
    source: github("snagnever/artifactlib", {branch: "main"}),
    build: {builder: "DOCKERFILE", dockerfilePath: "packaging/oci/Dockerfile"},
    start: startCommand,
    healthcheck: "/ready",
    healthcheckTimeout: 120,
    replicas: {[region]: 1},
    deploy: {
      drainingSeconds: 15,
      // The limit keeps the monthly cost low.
      limitOverride: {containers: {cpu: 1, memoryBytes: 1_000_000_000}},
      restartPolicyType: "ALWAYS",
    },
    domains: [
      {domain: applicationHost, port},
      {domain: `*.${contentDomain}`, port},
    ],
    volumeMounts: {
      [volumePath]: {...data, backupSchedules: ["DAILY", "WEEKLY"]},
    },
    env: {
      ADMIN_EMAIL: privateValue("ADMIN_EMAIL"),
      ARTIFACT_SERVER_CONTENT_DOMAIN: contentDomain,
      ARTIFACT_SERVER_ORIGIN: `https://${applicationHost}`,
      ARTIFACT_SERVER_SESSION_LIFETIME_HOURS: "168",
      ARTIFACT_SERVER_WORKOS_API_KEY: privateValue(
        "ARTIFACT_SERVER_WORKOS_API_KEY",
        {isSealed: true},
      ),
      ARTIFACT_SERVER_WORKOS_CLIENT_ID: privateValue(
        "ARTIFACT_SERVER_WORKOS_CLIENT_ID",
      ),
      ARTIFACT_SERVER_WORKOS_ISSUER: privateValue(
        "ARTIFACT_SERVER_WORKOS_ISSUER",
      ),
      PORT: String(port),
      // Railway mounts the volume as root, and the image runs as UID 1000.
      RAILWAY_RUN_UID: "0",
    },
  });

  return project("artifactlib", {resources: [data, artifactServer]});
});
