# Railway deployment

`.railway/railway.ts` describes one compact Artifact Server installation on
[Railway](https://railway.com): the service, the volume, the domains, the
variables, and the backup schedules. The Railway CLI compares the file with the
live project and applies the difference. There is no state file.

This configuration was not applied to a real Railway account yet. Only the type
check, the evaluation of the file, and the start command were tested.

## Before you start

- Railway CLI 5.42.1 or newer: `brew install railway`, or see the
  [CLI documentation](https://docs.railway.com/cli).
- Node.js 24.12 or newer.
- A Railway account with the Hobby plan, and access for the Railway GitHub App to
  the repository in `github(...)`.
- A WorkOS environment. See [the deployment guide](../../docs/deployment.md).
- Two domains. Change `applicationHost`, `contentDomain`, and the repository at
  the top of `.railway/railway.ts` if the installation is not for artifactlib.com.

## First installation

Run these commands from `deploy/railway`:

```sh
npm install --no-package-lock
cp .env.example .env
```

Write the four values in `.env`. Then create the project and look at the plan:

```sh
railway login
railway init --name artifactlib
set -a; . ./.env; set +a
npm run plan
```

The plan must show only new resources. Then apply it:

```sh
npm run apply
```

Show the DNS records, and create them at the DNS provider of each domain:

```sh
railway domain status app.artifactlib.com --service artifact-server
railway domain status '*.artifactlib.page' --service artifact-server
```

In the settings of the service, disable the automatic deployment. The
configuration file has no field for this setting. Without this step, each merge
to `main` starts a new version.

## Changes and updates

- To change the configuration, edit the file, then run `npm run plan` and
  `npm run apply`. Without values in the shell, Railway keeps the private values
  that it already has.
- To install a new version of the code, create a manual backup in the Backups
  tab. Then run `railway redeploy --from-source --service artifact-server`.
- Do not use `--confirm-destructive` before you read the plan. The removal of a
  volume also removes its backups.

## Limits

- The service has at most 1 vCPU and 1 GB of memory. The limit keeps the cost low.
- The volume has 5 GB, the maximum of the Hobby plan.
- Railway keeps the daily backups for 6 days and the weekly backups for 27 days.
  The backups stay in the same Railway account.
