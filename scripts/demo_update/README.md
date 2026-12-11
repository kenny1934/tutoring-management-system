# Automatic demo updates

The demo follows a successful production deployment when its approved database
schema and runtime settings are compatible. Updates compare commit SHAs, so
same-version fixes are included. A daily check catches missed triggers. The
workflow is inactive until `DEMO_AUTO_UPDATE_ENABLED` is set to `true`.

The controller comes from trusted `main`. It resolves candidate source from the
latest production deployment attempt, requires success and verifies main ancestry.
It never executes PR code or consumes artifacts from the triggering workflow.
This is necessary because a [`workflow_run` workflow can have elevated
permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run).

## What happens during an update

1. Check schema-related source fingerprints, the live demo schema, runtime
   settings, database isolation and the paused reset schedule. A mismatch holds
   the update before building or changing traffic.
2. Build both components from a clean export of the exact production commit.
   Use a dedicated demo artifact repository, build bucket and build identity.
   The frontend keeps the demo API, Google sign-in, share origin and test banner.
3. Deploy candidate revisions with `--no-traffic` and a candidate tag. Cloud Run
   supports [testing a tagged revision before moving normal traffic](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration).
4. Check backend health, five authenticated API reads, and nine signed-in pages
   on desktop and touch-phone contexts. Candidate browser API reads are forwarded
   to the candidate backend. Every data-changing browser method is blocked.
5. Promote backend then frontend, then repeat checks through the real frontend
   rewrite. Restore the original serving revisions if a check fails. Stop recovery
   if another operator has changed traffic or runtime settings.

The controller keeps a private recovery journal in the runner's temporary
directory. A separate `always()` step attempts recovery if the controller is
interrupted. A hard runner loss during promotion can still require manual
recovery; this mechanism reduces risk without claiming every update is infallible.
No deployment can substitute for production code review.

One bot-owned GitHub issue records a hold or failure. Identical holds do not edit
the issue again or add comments. Successful reconciliation closes it. A failed
candidate is not automatically built again for the same source commit. Use the
manual workflow's `retry` input after reviewing the cause. Schema/configuration
holds are checked daily so an approved correction can unblock the workflow.

Migrations, data refreshes, reset scheduling, live integrations and runtime
settings are never changed by this workflow. A missing optional summer course
is accepted only when its endpoint returns the exact documented 404 body. Other
API errors fail the smoke checks. Each page uses an isolated browser context;
HTTP errors are validated from the complete intercepted response before browser
delivery, so document teardown cannot invalidate a later body lookup. The
post-promotion request still uses the frontend URL and its real API rewrite.
Service workers are disabled in the verifier so requests cannot bypass its
[network controls](https://playwright.dev/docs/network#missing-network-events-and-service-workers).
Page contents, screenshots, tokens, database
metadata and cloud command output are not published as Actions artifacts.

## One-time activation

Keep actual cloud identifiers and account records in the existing private demo
hosting directory. This public document intentionally contains no live values.

Provision a dedicated updater service account and a separate build service
account, both named with the `csm-demo-` prefix. Do not reuse the production
deployment or default Compute service accounts. Grant only:

| Identity | Access |
| --- | --- |
| Updater | Cloud Run Developer on the two demo services; Service Account User on their dedicated runtime identities and the demo builder; Cloud Build Editor; Cloud SQL Client; read access to the reset schedule; access to the demo reader password and demo JWT secrets; access to its own build bucket and artifact repository. |
| Builder | Artifact Registry Writer on the dedicated demo repository and object access on the dedicated demo build/log bucket. |
| Database verifier | `SELECT, SHOW VIEW` on `csm_demo.*` only, as `csm_demo_verify`. |

Use a dedicated frontend runtime identity before approving the initial runtime
fingerprint if the frontend still uses a shared default service account. Bind
Workload Identity Federation to this repository's trusted main-branch workflow.
Do not give the updater production service writes, database write privileges,
production secrets, or scheduler update permissions.

Set these repository variables:

| Variable | Purpose |
| --- | --- |
| `DEMO_WORKLOAD_IDENTITY_PROVIDER` | The approved federation provider. |
| `DEMO_UPDATER_SERVICE_ACCOUNT` | The dedicated updater identity. |
| `DEMO_UPDATE_CONFIG` | The private configuration JSON described below. |
| `DEMO_AUTO_UPDATE_ENABLED` | Set to `true` only after reviewing configuration and a manual first run. |

`DEMO_UPDATE_CONFIG` has these keys. Its values identify resources; passwords and
signing keys stay in Secret Manager:

```text
project, region, instance, artifact_repository, staging_bucket,
build_service_account, updater_service_account,
database_user, database_password_secret, jwt_secret, smoke_tutor_id,
frontend_origin, reset_job, expected_schema_digest,
expected_runtime: {backend, frontend}
```

The artifact repository must start with `csm-demo`; `staging_bucket` is a `gs://`
bucket URI; both service-account values are account emails. The verifier login
must be `csm_demo_verify`. Choose an existing active Super Admin and an existing
student/session for authenticated verification. The controller reads these
records and never creates test accounts or financial records.

Run `update.py --inspect --state-dir <private-temp-directory>` with the private
configuration in `DEMO_UPDATE_CONFIG` to obtain fingerprints without deploying.
Initial fingerprint fields can contain 64 zeroes while using `--inspect` only.
Review the schema and runtime before copying the returned values into the
repository variable. The source schema fingerprint belongs in `policy.json`.
It covers SQL files under `database/` and backend model files. It is deliberately
conservative: even a harmless edit to one of those files requires a baseline
review. It is never refreshed automatically.

Install verifier dependencies with `python -m pip install -r scripts/demo_update/requirements.txt`
and the existing frontend dependencies with `npm ci --ignore-scripts --prefix webapp/frontend`.
Python and cloud operations run on the native Ubuntu runner, where setup-python
provides a compatible SSL runtime. Only browser checks run inside the pinned
Playwright image. The browser receives a short-lived demo token through stdin
and read-only mounts for verifier code and node_modules; cloud credentials and
the checkout root stay outside the container. CI and activation both launch a
credential-free browser probe with a synthetic loopback HTTP fixture before
relying on this runtime. The fixture never starts the app or reads its database.

Use the Playwright container version recorded in the workflow. A manual first
run can be enabled briefly using the same flag, then inspected before leaving
automatic updates enabled. No separate release/version bump is needed.

## When an update is held

Read the issue's stage and source commit. For schema changes, review and apply
only the required demo migrations through the repository migration runner under
task-specific authorisation. Verify existing records, then review and update
the source/live-schema fingerprints. For intended settings changes, review a
new runtime fingerprint. Neither action refreshes demo data.

After a failed build or smoke check, diagnose the cause and run the manual
workflow with `retry: true`. There is no automatic retry loop. To stop future
automatic updates, set `DEMO_AUTO_UPDATE_ENABLED` to `false`; retain the recovery
step for any run already in progress.

## Local safety checks

These tests use in-memory cloud state and do not connect to a database, start an
application server or build the application:

```bash
python -m unittest discover -s scripts/demo_update/tests -v
node scripts/demo_update/smoke.test.cjs
node scripts/demo_update/notice.test.cjs
```
