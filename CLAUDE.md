# Katha — collaborative memory book app

A private mobile-first web app where a group of friends or family contribute photos, voice notes and written memories. The system turns them into a six-chapter book that is printed and shipped, with the original voices playable from the book. This repo is the software that collects, reconciles, drafts, approves and exports one correct book per project.

The founder (Captain) is a solo, student founder. He reads and approves every plan. Optimise for code he can understand and maintain, not for cleverness.

## Read before working

Do not load these all at once. Read the one(s) the current task needs:

- `docs/build-plan.md` — milestones M0–M11, scope and acceptance criteria. **Always read the current milestone section first.**
- `docs/product-spec.md` — users, the 13-step workflow, the 8 screens, business rules.
- `docs/architecture.md` — stack, folders, API, storage, jobs, security.
- `docs/ai-pipeline.md` — transcription, claims, outline, chapter drafting, the no-invention rules, prompt and JSON contracts.
- `docs/decisions.md` — settled decisions and open TBDs. Never silently decide a TBD.
- `docs/transcription-providers.md` — TBD-06 research (Sarvam, Deepgram, ElevenLabs) and test plan.
- `docs/security.md` — security layers, staff accounts, alerts, incident steps. Read before touching auth, roles or limits.
- `docs/progress.md` — what is done, what is next, known issues. Update it at the end of every session.
- `CHANGELOG.md` — what changed for people using or running the app. Add a line under "Unreleased" with every change they would notice.
- `supabase/migrations/` — the schema is the source of truth for data shapes.

## Stack (summary — details in architecture.md)

- pnpm workspace monorepo, TypeScript strict everywhere, Node LTS.
- `apps/web` — React + Vite + TypeScript, React Router, TanStack Query, zod, Astryx components. Mobile-first, accessible.
- `apps/api` — Hono, deployable to Cloudflare Workers; also runs locally with `wrangler dev`.
- `apps/worker` — Node + TypeScript process that claims jobs from Postgres; FFmpeg; PDF rendering.
- `packages/shared` — zod schemas, types, constants shared by all apps.
- Supabase: Auth + Postgres (RLS on every table). Object storage through an S3-compatible adapter (Supabase Storage locally, Cloudflare R2 or Supabase in production).
- Tests: Vitest (unit/integration), Playwright (e2e), pgTAP-style SQL tests or Vitest against local Supabase for RLS.

## Commands

- `pnpm install` — install
- `pnpm dev` — web + api + worker together
- `pnpm test` — all unit and integration tests (`*.db.test.ts` need `supabase start`; `pnpm vitest run --project unit` skips them)
- `pnpm test:e2e` — Playwright
- `pnpm lint` / `pnpm typecheck` — must pass before any milestone is called done
- `supabase start` / `supabase db reset` — local database from migrations + seed
- `pnpm env:local` — write `.env` from `.env.example` + `supabase status` (never read or print `.env`)
- `pnpm db:smoke` — run and check `supabase/tests/rls_and_queue_smoke.sql` (via `docker exec` into `supabase_db_katha`; psql is not installed on the host)
- `pnpm eval` — AI-pipeline eval on `apps/worker/eval/projects/*.json`; writes the "Latest eval" block in docs/progress.md
- `pnpm load` — load test against a running API; `pnpm check:bundle` — no secrets in the web bundle; `pnpm cost:report [YYYY-MM]` — job costs
- `pnpm totp:local` — authenticator code for the seeded local staff users (asked at `/verify`)
- `docs/hardening.md` — M11 results and what still needs staging
- `pnpm --filter @storybook/web theme` — rebuild the theme after editing `apps/web/src/theme/katha.source.ts`
- `pnpm exec astryx component <Name>` (in `apps/web`) — how to use an Astryx component; check it before guessing props
- `pnpm job:ping` — enqueue a `system.ping` job for the worker
- Sign-in codes in local dev and e2e come from Mailpit (http://127.0.0.1:55324). API tests use real local users via `apps/api/src/test/harness.ts`.
- Stop `pnpm dev` before `pnpm test`: a running worker steals the jobs the database tests enqueue. `pnpm test:e2e` starts its own API + worker + web if none are running.
- Uploads need FFmpeg (`ffprobe`) on the machine running the worker.
- Local Supabase uses ports 553xx (API 55321, DB 55322), not 543xx, because another local project uses the defaults.

If a command here is wrong or missing, fix this file in the same change.

## Non-negotiable rules

1. **Never invent memories.** No generated text may add facts, dates, places, dialogue, weather, feelings, motives or inner thoughts that are not in an approved source. Every factual passage links to source claim IDs. See `docs/ai-pipeline.md`.
2. **Authorise every operation server-side.** Knowing an ID is never enough. Check project membership and role in the API for every request, and keep RLS enabled on every table as a second wall. One project must never see another project's data, files, audio or exports.
3. **All writes go through the API.** The web client reads via Supabase with RLS, but every insert, update and delete goes through an API endpoint that validates with zod, authorises, and writes an `audit_events` row.
4. **Private storage only.** No public buckets, no public URLs. Uploads use short-lived presigned URLs for one random key; the API verifies size, real MIME type and SHA-256 before attaching a file. Never log presigned URLs.
5. **No long work in HTTP requests.** Transcription, extraction, drafting, audio processing and PDF rendering run as jobs in the `jobs` table, claimed by the worker with a lease. The API returns a job ID.
6. **Idempotency.** Job idempotency key = hash(project, source version, operation, config). Payment webhooks and print orders must be safe to retry. Paid generation credits are reserved atomically at enqueue time.
7. **Optimistic concurrency.** Every editable record has a `version`. A stale save returns 409 and the UI asks the user to reconcile; never overwrite another person's edit.
8. **Approvals are tied to versions.** Changing a source invalidates dependent approvals. Only an `approved` edition can enter production. Payment success alone never releases a book.
9. **Keep originals.** Never overwrite an uploaded original; derived files (previews, transcoded audio) are new assets.
10. **Secrets stay server-side.** Service-role keys, AI keys and storage credentials live only in the API and worker. Never read or print `.env` files; use `.env.example` for names.
11. **Adults only in the pilot.** Contributors attest they are 18+. Do not build flows for minors without an explicit decision in `docs/decisions.md`.
12. **Swappable providers.** Transcription, text generation, storage, email and payments sit behind small interfaces in `packages/shared` or the worker, each with a `mock` implementation used in tests and local dev.

## How to work in this repo

- **One milestone at a time.** Plan first (the founder reviews), then implement in small commits, then verify against the milestone's acceptance criteria.
- Before coding, restate the milestone's acceptance criteria and list the files you will touch.
- Write or update tests with every change. A milestone is done only when its acceptance tests pass, `pnpm lint` and `pnpm typecheck` are clean, and `docs/progress.md` is updated.
- Schema changes are new migration files; never edit an applied migration. Add RLS policies, and grants for `katha_api` and `katha_worker`, in the same migration as the table.
- Prefer boring, explicit code. No new dependency without saying why in the plan.
- If the spec is ambiguous or a TBD in `docs/decisions.md` blocks you, stop and ask. Do not guess on money, consent, privacy or print/audio output.
- Explain your changes in plain language at the end of each task: what changed, how to run it, how it was tested, what is still open.

## Style

- New UI uses Astryx controls and our theme tokens. Older screens still use `styles/legacy.css`; move one when you work on it. React Bits is for public pages only.
- TypeScript strict; no `any` without a comment explaining why.
- Validate every API input and every AI output with zod.
- Small functions, named exports, files under ~300 lines.
- UI: one primary action per screen, visible labels, keyboard navigation, readable contrast, large touch targets, no autoplay audio, drafts autosave.
- User-facing copy is plain, warm and short. Errors say what happened and what to do next.
