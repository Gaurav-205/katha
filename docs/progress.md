# Progress

Claude Code updates this file at the end of every session. Newest entry first.

## Current state

- Current milestone: M1 — Accounts, projects, invitations (done, awaiting founder review)
- Next milestone: M2 — Memories and uploads
- Blocked by: nothing for local work. TBD-12 (email provider) before invites go to production; TBD-14 (invite email must match) to confirm.

## Milestone status

| Milestone | Status | Finished | Notes |
| --- | --- | --- | --- |
| M0 Foundations | done | 2026-11-14 | Awaiting founder review and `/verify M0` |
| M1 Accounts, projects, invitations | done | 2026-11-14 | Awaiting founder review and `/verify M1` |
| M2 Memories and uploads | not started | | |
| M3 Transcription and corrections | not started | | |
| M4 Claims, timeline, questions | not started | | |
| M5 Outline | not started | | |
| M6 Chapters and review | not started | | |
| M7 Audio tracks | not started | | |
| M8 Layout and proofs | not started | | |
| M9 Edition freeze and export | not started | | |
| M10 Production, orders, delivery | not started | | |
| M11 Hardening | not started | | |

## Known issues

- Seed creates 4 users, so the smoke test's unasserted "profiles auto-created" line prints 7, not 3. Harmless.
- Worker runs one job at a time; `WORKER_AI_CONCURRENCY` / `WORKER_MEDIA_CONCURRENCY` are parsed but unused until M2+ adds real jobs.
- API runs on Node via `@hono/node-server`, not `wrangler dev`. Cloudflare Workers deployment is not set up yet.
- Rate limit on invite claim is in-memory per API instance (10/min per user). Move to shared storage before running several instances (M11).
- People in the story: add and list in the UI; the edit endpoint (`PATCH /v1/projects/:pid/people/:id`) exists but has no UI yet.
- Console mailer logs only recipient and subject (bodies hold invite links). In dev, the organiser sees the link on screen once.
- CI workflow (`.github/workflows/ci.yml`) is written but has not run: no GitHub remote yet.

## Session log

<!-- Template for each entry:
### YYYY-MM-DD — Mx — short title
- Built:
- How to try it:
- Tests added / passing:
- Decisions taken (also add to decisions.md):
- Open questions for the founder:
- Next step:
-->

### 2026-11-14 — M1 — Accounts, projects, invitations
- Built: email sign-in with a 6-digit code (Supabase OTP; local template `supabase/templates/magic_link.html`), first-run name + 18+ attestation (`POST /v1/me/profile`). API middleware: JWT verified against Supabase JWKS (`jose`), profile load, `requireAdult`, `loadProject` (404 for non-members and malformed IDs), `requireActor`, zod bodies, `audit()` in the same transaction as every write, typed errors (400/401/403/404/409/422/429). Project state machine in `packages/shared/src/project-state.ts` with `POST /v1/projects/:pid/transition` (version-checked; system-only moves refused). Routes: create/edit project (409 on stale version), invitations (create, resend with fresh token, withdraw, claim), revoke member, people in the story. Invite tokens: 32 random bytes, only SHA-256 stored, single use, 14-day expiry, link carries the token in the URL fragment. First invite moves the book DRAFT → COLLECTING. Screens: sign-in, welcome, your books, 1 Create a book, 2 People and invitations, invite claim, book home.
- How to try it: `supabase start`, `pnpm dev`, open http://127.0.0.1:5173 and sign in with any email; read the code at http://127.0.0.1:55324 (Mailpit). Create a book, invite a second email, open the link shown in a private window (or on your phone via `http://<laptop-ip>:5173`, after setting APP_BASE_URL and VITE_API_URL to that IP), sign in as that email.
- Tests added / passing: `pnpm test` 43/43 — new: state machine (6), M1 integration against real local Supabase tokens (attestation, create + audit, validation, stale 409, transitions, non-member 404 on all 8 project routes, RLS outsider sees nothing, token hash only, contributor cannot invite/resend/withdraw, organiser cannot invite editors, duplicate invites, withdrawn/expired/old-resent/garbage/wrong-account/used tokens give identical answers, claim rate limit, revoked member loses API and RLS access at once, people CRUD + 409, every action audited, browser cannot write or read audit log), and the SQL smoke test as an automated Vitest assertion. `pnpm test:e2e` 3/3 incl. organiser creates + invites, contributor claims on a 390 px phone viewport. Lint and typecheck clean.
- Decisions taken: TBD-14 provisional default (invite email must match). Local auth rate limits raised in `supabase/config.toml` (local only). Removed the M0 `/v1/_echo` route.
- Open questions for the founder: confirm TBD-14. Please review the middleware in `apps/api/src/middleware/` (the M1 note asked to see it before routes; it was built in one pass this time).
- Next step: `/verify M1`, then M2 plan.

### 2026-11-14 — M0 — Foundations
- Built: pnpm workspace (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `e2e/`), TypeScript strict, ESLint, Prettier, Vitest (projects `unit` and `db`), Playwright. Supabase CLI project (`supabase/config.toml`, private bucket `storybook-private`, ports 553xx) using the init migration unchanged; `supabase/seed.sql` (staff, organiser, two contributors, demo project). Shared: SQL enum mirrors, env zod schemas, provider interfaces `ObjectStore`, `Transcriber`, `TextModel`, `Mailer`, `PaymentProvider` with memory/mock/console implementations. API: Hono `/health` (checks DB), request ID, CORS to `APP_BASE_URL`, typed error shape, zod body helper, logs without query strings. Worker: claim with lease, heartbeat at lease/3, complete/fail (retryable vs `PermanentJobError`), `fail_exhausted_jobs` sweep, graceful stop, `system.ping`. Web: router, TanStack Query, Supabase client, accessible base styles, health check on the home page, sign-in placeholder. GitHub Actions workflow. README.
- How to try it: `supabase start`, `pnpm env:local`, `pnpm dev`, open http://127.0.0.1:5173 (shows "Server and database are up."). In another terminal: `pnpm job:ping` and watch the worker log `succeeded`.
- Tests added / passing: `pnpm test` 16/16 (unit: providers, env, API shell; db: SQL enum mirror, ping succeeds, retry vs permanent failure, lease expiry recovery, real worker process SIGKILLed mid-job then finished by a second worker). `pnpm db:smoke` 28/28 checks. `pnpm test:e2e` 1/1 at 390 px. `pnpm lint`, `pnpm typecheck` clean.
- Decisions taken: TypeScript pinned to 6.0.x because typescript-eslint does not yet support TS 7. Local Supabase ports moved to 553xx (tooling only, not a product decision).
- Open questions for the founder: none blocking M1 locally. Please run `/verify M0` and review.
- Next step: M1 plan (`/milestone M1`).

### 2026-11-13 — Kit created
- Built: specs, schema migration, smoke test (passed on Postgres 16 with auth/storage stubs: isolation, private drafts, blocked direct writes, idempotent queue with credit refunds, lease recovery, edition invalidation).
- Next step: M0.
