# ADR 0010 · GitHub Actions drives delivery: publish the image, deploy the commit, check production

- **Status:** Accepted · 2026-12-01
- **Supersedes:** the deploy trigger in [ADR 0002](0002-render-paas-docker.md) (`autoDeployTrigger: checksPass`)

## Context
Milestone 4 asks for a full CI/CD pipeline (Ch. 10). After Milestone 3 we had continuous integration
(every push: typecheck, migrations, tests, bundles, dependency audit, Docker build) and Render deployed
`main` by itself once those checks passed. Three things were missing for continuous delivery and deployment:

1. **No release artifact.** CI built the Docker image and threw it away; Render built its own. Nothing
   recorded which image went with which commit, so "roll back to the version from last Tuesday" meant
   rebuilding it.
2. **No check after a deploy.** Nothing confirmed that production came up, reached its database, or still
   refused unauthenticated requests. A missing `FIREBASE_PROJECT_ID`, or a dev setting leaking into
   production, would only be noticed by a user.
3. **The pipeline wasn't visible in one place.** The deploy happened in Render's dashboard; GitHub showed
   only CI.

Adding a post-deploy check to Render's automatic mode doesn't work: with "after CI checks pass", Render
waits for *every* check on the commit, including the job that waits for Render. Each would wait for the other.

## Decision
A second workflow, [`.github/workflows/cd.yml`](../../.github/workflows/cd.yml), starts when CI finishes
on `main` and does nothing unless that run was green:

1. **Release.** Build the API image from the exact commit CI tested and push it to GitHub Container
   Registry as `ghcr.io/no-ad-technologies/budgetsplit-api:<sha>` (and `:main`). The image carries its
   commit (`GIT_COMMIT` build arg, OCI labels), and `GET /health` reports it.
2. **Deploy.** Call the Render service's deploy hook with `?ref=<sha>`, so Render deploys that commit and
   no other. Skipped when the merge changed nothing under `apps/api/`, `packages/shared/`, the lockfiles or
   `render.yaml` (the job the old `buildFilter` did). Recorded as a GitHub deployment to `production`.
3. **Verify production.** [`scripts/smoke-production.mjs`](../../scripts/smoke-production.mjs) polls
   `/health` until it reports the new commit with the database up, then checks that a request with no
   token, with the old `X-User-Id` dev header, and with an unsigned `alg: none` token each get `401`,
   and that plain HTTP redirects to HTTPS. Any failure turns the run red.

Render's auto-deploy is set to `off` in `render.yaml`, so this workflow is the only way code reaches
production. The deploy hook URL is a secret (`RENDER_DEPLOY_HOOK_URL`); the live URL is a repository
variable (`PRODUCTION_URL`). Without them, the release still happens and the other two steps are skipped
with a warning rather than failing every merge.

## Consequences
- Every production deploy is a commit that passed CI, and every release has an image in GHCR named by
  its commit. Rolling back is "revert the merge" (CI and CD run again) or "redeploy the previous release"
  in Render's dashboard; the image to compare against is always available.
- A broken production configuration is caught minutes after the merge, by the pipeline, not by a user.
  The smoke test was checked against the real image both ways: it passes in `AUTH_MODE=firebase` and
  fails when the dev header is accepted.
- Render still builds from the Dockerfile at that commit rather than pulling the GHCR image, so the two are
  built from identical sources but are not byte-identical. Switching the service to deploy the GHCR image
  would close that gap; it needs registry credentials in Render and wasn't worth it at this size.
- One more secret to manage. Render can regenerate the hook if it leaks; the worst a leaked hook can do is
  redeploy a commit that is already in the repository.
- `workflow_run` workflows run from the copy of `cd.yml` on `main`, so a change to this file only takes
  effect after it merges.
