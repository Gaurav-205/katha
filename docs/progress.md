# Progress

Claude Code updates this file at the end of every session. Newest entry first.

## Current state

- Current milestone: M0 — Foundations (done, awaiting founder review)
- Next milestone: M1 — Accounts, projects, invitations
- Blocked by: nothing for local work. TBD-12 (email provider) before invites go to production.

## Milestone status

| Milestone | Status | Finished | Notes |
| --- | --- | --- | --- |
| M0 Foundations | done | 2026-11-14 | Awaiting founder review and `/verify M0` |
| M1 Accounts, projects, invitations | not started | | |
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
- `/v1/_echo` is a dev route that exercises the zod helper; remove it when M1 adds real routes.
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
