# Changelog

All notable changes to BudgetSplit. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Each entry names the story it serves, so any change can be traced back (and reverted) by story.

## [Unreleased]

### Added
- **US-01 · Sign in and keep my data across devices.** The API verifies a Firebase ID token on every
  request (`AUTH_MODE=firebase`, `FIREBASE_PROJECT_ID`; ADR 0007) and creates the account on first
  sign-in; `GET /users/me` returns it. Any missing, expired, forged or wrong-project token is a 401.
  Mobile: sign-in / create-account screen (email + password), ID token kept in memory, refresh token in
  the Keychain / Keystore (`expo-secure-store`), sign-out. New dependencies: `jose` (API),
  `expo-secure-store` (mobile). Setup: [docs/auth-setup.md](docs/auth-setup.md).
  Not yet done from the story: Google sign-in and email links (client-only follow-up).
- **Per-user rate limit.** Every authenticated route allows 120 requests per user per minute
  (`RATE_LIMIT_PER_MINUTE`), then answers `429 rate_limited` with `Retry-After` (ADR 0008).
- Request logs no longer contain invite tokens: `POST /invites/<token>/accept` is logged as
  `/invites/[token]/accept`. The database already stored only the token's hash; the log kept the plain value.
- **US-02 · Create a group and invite roommates.** `POST /groups` (creator becomes admin); admins create,
  list and revoke 7-day invite links (`/groups/:id/invites`), stored only as SHA-256 hashes (migration
  `20261103173129_group_invites`); `POST /invites/:token/accept` joins. Joins lock the group row so
  concurrent joins can't double-insert or pass the 50-member cap. Home screen can start or join a group;
  admins get an invite card with the Share sheet.
- **US-04 · Split by percentage or custom amounts.** `POST /groups/:id/expenses` takes an optional
  `split` (`EVEN` | `PERCENT` | `EXACT`); percentages travel as integer basis points. Leftover cents go
  in join order to members whose exact share has a fraction of a cent, so a 0% member always pays $0.00.
  The mobile form has Evenly / By % / Amounts, shows what is left to assign, and keeps Save disabled
  until the shares add up. New error code `share_not_member`.
- **US-06 · Fewest payments to settle up.** `GET /groups/:id/settle-up` returns the exact minimum
  number of payments for up to 12 members with a balance (dynamic program over subsets, ADR 0006) and a
  greedy plan of at most n − 1 payments above that (`exact: false`). Settle-up card on the group screen.
- **US-07 · Confirm a settlement on both sides.** New `settlements` table (migration
  `20261103172629_settlements`) with CHECK constraints for the audit trail. Payer records
  (`POST /groups/:id/settlements`), receiver confirms or rejects with a reason
  (`.../:settlementId/confirm`, `.../reject`); only confirmed settlements change balances
  (`net = paid − share + sent − received`). A double confirm or a race returns 409 instead of counting twice.
  Group screen: "Record payment" and a "Waiting for confirmation" card.
- Equivalence-partitioning table for `splitByPercent` and `splitExact`
  ([docs/testing/equivalence-partitioning.md](docs/testing/equivalence-partitioning.md)).
- Threat model for Milestone 4: session hijacking and denial of service, with the measures implemented
  and proposed for each ([docs/security/threat-model.md](docs/security/threat-model.md), ADR 0009).
  Updated Dec 1: the post-deploy production check and the dependency audit are listed as implemented
  measures, and the note about unmerged branches is gone.
- **Production is live** (Dec 1): Render web service `budgetsplit-api` + Postgres `budgetsplit-db` (free plan
  until Dec 31, 2026), Firebase project `budgetsplit-ba737` (email + password, 8+ character policy),
  GitHub secrets `ANTHROPIC_API_KEY` and `RENDER_DEPLOY_HOOK_URL`, variable `PRODUCTION_URL`. Smoke test and
  an end-to-end sign-up → group → invite → expenses → settle-up → AI summary run passed against it.
- **D4 report** ([docs/m4-report.md](docs/m4-report.md)): each Milestone 4 requirement with its evidence.
  README status, backlog (US-01 and US-11 done; US-01's Google / email-link wording recorded as a
  client-only follow-up) and architecture notes updated.
- AI-generated tests for `splitByPercent`, evaluated against 9 seeded bugs with
  `npm run test:seeded-bugs -w @budgetsplit/api` ([docs/ai/m3-ai-generated-tests.md](docs/ai/m3-ai-generated-tests.md)).

- D3 docs: [refactoring log](docs/refactoring-log.md), [AI pair-programming log](docs/ai/m3-pair-programming-log.md),
  [D3 report](docs/m3-report.md); screenshots in `docs/images/m3/`.
- Integration tests for `GET /users/me/groups` (it had none).
- **US-11 · Neutral AI fairness summary.** `GET /groups/:id/summary?days=30|90` returns each member's
  paid / own-share totals for the window and, when available, a short summary written by Anthropic's
  `claude-haiku-5-5` (`ANTHROPIC_API_KEY`, optional). The model receives aliases and totals only
  (ADR 0005); its answer is shown only if every figure in it is one the server sent, it names only known
  aliases, and it contains no judgement, link or prompt text. Otherwise the app shows "Summary
  unavailable" with the numbers. Summaries are cached until the numbers change; model calls are capped
  at 5 per member and 10 per group per 10 minutes and 500 per day. Mobile: "Contribution summary" card.
- **CD pipeline (Ch. 10, ADR 0010).** `.github/workflows/cd.yml` runs after CI passes on `main`:
  publishes the API image to GHCR as `ghcr.io/no-ad-technologies/budgetsplit-api:<commit>`, deploys that
  exact commit through the Render deploy hook (`RENDER_DEPLOY_HOOK_URL` secret; recorded as a GitHub
  deployment to `production`), then runs `scripts/smoke-production.mjs` against `PRODUCTION_URL`: waits for
  `/health` to report the commit with the database up, and checks that no token, the old `X-User-Id`
  header and an unsigned `alg: none` token all get 401 and that HTTP redirects to HTTPS. Docs-only merges
  are released but not redeployed. `GET /health` now also reports the commit baked into a published image
  (`GIT_COMMIT` build arg; `releaseVersion` in `config.ts`, 2 new tests).
- Prompt-injection tests and a ten-case evaluation set for the summary, with a live runner
  (`npm run eval:ai -w @budgetsplit/api`) and a manual GitHub Actions workflow
  ([docs/ai/m4-ai-evaluation.md](docs/ai/m4-ai-evaluation.md)).

### Changed
- **Render's auto-deploy is off** (`render.yaml`: `autoDeployTrigger: "off"`, `buildFilter` removed); the CD
  workflow triggers every deploy instead. Render's "after CI checks pass" mode would have waited for the
  CD workflow's own post-deploy check, which waits for Render. ADR 0002's deploy trigger is superseded.
- **Production no longer accepts the `X-User-Id` dev header.** `render.yaml` sets `AUTH_MODE=firebase` and
  drops `ALLOW_DEV_AUTH_IN_PRODUCTION`. The dev stub remains for local development and tests (ADR 0004).
  `createApp` takes an `authenticate` middleware; the mobile app reads the signed-in user from `useMe()`
  instead of `DEV_USER_ID`.
- CI runs the full suite on **every push to every branch** (was: `main` only) plus every PR and manual
  re-runs; runs on `main` are never cancelled, so every main commit gets a result. Status badge in the README.
- `userGroups.routes.ts` reuses `getGroupBalances` instead of a copied balance query (refactoring log #3);
  `HomeScreen` uses the shared theme, `netColor` and a `useMyGroups` hook (refactoring log #4).
- Balances count confirmed settlements: `MemberBalanceDto` gains `sentCents` and `receivedCents` (US-07).
- `createEvenExpense` is now `createExpense`; `GET /groups/:id` goes through `groups.service.ts`.
- Structured logging through pino (`apps/api/src/logger.ts`) replaces manual `console.log(JSON.stringify(...))`
  in `server.ts`, `requestLog.ts` and `errors.ts`; errors and stacks serialize automatically.
- Shared `ApiErrorCode` constants in `packages/shared` replace hardcoded error-code strings across the API,
  the mobile client and the tests.
- Safer type guards in `errors.ts` (`in`-operator for body-parser errors, `instanceof Error` for stack traces).
- Split `createEvenExpense` into `findReplay` and `resolveShares` helpers so the transaction holds only the
  writes and idempotency-critical reads.
- Mobile `GroupScreen` decomposed into `useGroupData`, `BalanceList` and `ExpenseForm`, with a shared `theme`.

### Fixed
- **AI summary: answers cut off by the model's thinking (US-11).** The first live evaluation (Dec 1) passed
  18 of 30 answers, below the 80% bar: `claude-haiku-5-5` thinks by default, thinking tokens count against
  the 220-token cap, and answers in 4 of the 10 cases came back empty or cut off mid-sentence (members
  would have seen "Summary unavailable" for bigger groups). After the fix: 28 of 30. The request now turns thinking off, and an answer with
  `stop_reason: "max_tokens"` or `"refusal"` is never shown. ADR 0005 updated; 1 new test.

### Security
- **Dependency advisories published after Nov 12 (threat model, attack 2).** CI's
  `npm audit --omit=dev --audit-level=critical` step would have failed on the next push: a critical advisory
  for `cross-spawn` and a high one for `body-parser` (denial of service through a crafted compressed body,
  which is exactly the attack in the threat model). Updated within their existing ranges: `body-parser`
  2.4.0, `cross-spawn` 7.1.2, `qs` 6.17.1, `fast-uri` 3.1.9, `node-forge` 1.4.4. Prisma 7.10.0 → 7.10.1
  (`prisma`, `@prisma/client`, `@prisma/adapter-pg` together), and an `overrides` entry pins `effect` to
  3.22.5, because Prisma's config loader pins a version with a ReDoS advisory. Result: **0 known
  vulnerabilities in the API's production dependencies** (was 1 critical, 6 high, 2 moderate).
  The remaining advisories are in Expo's build tooling (`@expo/cli`, `glob`, `xcode`, `uuid`), which runs on a
  developer's machine and is not in the app bundle or the API image; they clear with the next Expo SDK 57
  patch through `npx expo install --fix` (a partial bump left two copies of `expo` in the tree, so it was
  not done here). Checked: typecheck, 350 tests, API bundle, Metro bundle, Docker image build and a
  container smoke test (`/health` 200, unauthenticated request 401).

## [0.1.0] - 2026-10-13 · Milestone 2: foundation and walking skeleton

### Added
- Monorepo with npm workspaces: `apps/api`, `apps/mobile`, `packages/shared`.
- API (Express 5, Prisma ORM 7, PostgreSQL): `GET /health`, `GET /groups/:id`, `GET /groups/:id/balances`,
  `GET` and `POST /groups/:id/expenses` with even splits in integer cents and idempotent retries (US-03, US-05).
- Database schema and first migration, with CHECK constraints on money columns and composite foreign keys that keep
  payers inside their group.
- Dev-only auth stub and real group-membership authorization (seam for US-01).
- Demo seed: "Maple St House" with Maya, Josh, Priya and Sam, plus Riley as a non-member.
- Expo app: one group screen showing balances and an add-expense form (US-03, US-05).
- Shared package: API contract types, `formatCents`, `parseDollarsToCents`, `describeNet`.
- Tests: 23 shared, 7 mobile, 38 API (unit and integration against a real Postgres test database).
- Dockerfile for the API, Docker Compose for local Postgres, Render Blueprint (`render.yaml`).
- GitHub Actions CI: API, shared + mobile (including a Metro bundle), Docker build.
- Board backlog (`docs/board/backlog.json`) and `scripts/bootstrap-board.mjs` for GitHub issues and Project.
- Docs: architecture, branching workflow, ADRs 0001–0006, walking-skeleton evidence.

### Decided
- Modular monolith, no microservices (ADR 0001); Render PaaS with Docker (ADR 0002); integer cents (ADR 0003);
  dev auth stub until Firebase Auth (ADR 0004); LLM privacy (ADR 0005); exact settlement up to 12 members (ADR 0006).
- Pinned Prisma ORM 7.10.0 (the `prisma` package's `latest` tag on npm points at an 8.0 release candidate).
- Pinned React 19.2.3 across the workspace with npm `overrides`: Prisma's CLI pulled in React 19.3.0, which would
  have put two copies of React into the mobile bundle.
