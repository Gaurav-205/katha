# Katha

A private, mobile-first web app where a group of friends contributes photos, voice notes and written memories, which become a printed six-chapter book with the original voices playable from it.

Status: **M0–M16 built**. Local development uses mock AI, transcription, payment and email providers. What changed: `CHANGELOG.md`. What is done and what is open: `docs/progress.md`.

## Setup (macOS)

You need: Git, Node.js 22+ (24 recommended), pnpm (`corepack enable pnpm`), Docker Desktop (running), the Supabase CLI (`brew install supabase/tap/supabase`), FFmpeg (`brew install ffmpeg`).

```bash
pnpm install
supabase start          # first run downloads Docker images (several minutes)
pnpm env:local          # writes .env from .env.example + `supabase status` (never commit .env)
pnpm db:smoke           # RLS + job-queue smoke test against local Supabase
pnpm dev                # web http://127.0.0.1:5173, api http://127.0.0.1:8787, worker
```

Local Supabase runs on ports **553xx** (API 55321, DB 55322, Studio 55323, Mailpit 55324), so it can run beside other local Supabase projects that use the default 543xx ports.

Sign in with any email: local emails (with the 6-digit code) land in Mailpit at http://127.0.0.1:55324.

Seeded local users (password `storybook-local`, local only): `staff@storybook.test`, `organiser@storybook.test`, `asha@storybook.test`, `ravi@storybook.test`. Staff are also asked for an authenticator code: run `pnpm totp:local`. Demo project: "Hostel Block C, 2019–2023".

## Daily commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | API + worker + web together |
| `pnpm test` | All Vitest tests (unit + database; database tests need `supabase start`) |
| `pnpm vitest run --project unit` | Unit tests only, no database |
| `pnpm test:e2e` | Playwright tests at 390 px width (starts api and web if not running) |
| `pnpm lint` / `pnpm typecheck` | Must pass before a milestone is done |
| `pnpm db:smoke` | Runs `supabase/tests/rls_and_queue_smoke.sql` and checks every expectation |
| `pnpm job:ping [sleepMs]` | Enqueues a `system.ping` job; the running worker marks it `succeeded` |
| `node scripts/verify-package.mjs package.tar` | Checks an exported edition package (checksums, manifest, tracks vs buttons) |
| `pnpm load` | Load test against a running API (20 contributors + 100-upload burst) |
| `pnpm check:bundle` | Builds the web app and checks no server secrets are in it |
| `pnpm cost:report [YYYY-MM]` | Processing cost per operation and per book from the job log |
| `pnpm eval` | Runs the AI-pipeline checks on fictional projects with known traps; updates `docs/progress.md` |
| `pnpm totp:local` | Authenticator code for the seeded staff users |
| `pnpm --filter @storybook/web theme` | Rebuilds the theme after editing `apps/web/src/theme/katha.source.ts` |
| `supabase db reset` | Rebuild the local database from migrations + `supabase/seed.sql` |

## Layout

```
apps/web       React + Vite app: public pages, member screens, staff screens
apps/api       Hono API: every write, sign-in checks, rate limits, email
apps/worker    Job runner: claims jobs with a lease, heartbeats, retries, sweeps
packages/shared  SQL enum mirrors, env schemas, provider interfaces + mocks
supabase/      migrations (source of truth), seed.sql, tests
e2e/           Playwright
docs/          Product spec, architecture, AI pipeline, build plan, decisions, progress
```

Start with `CLAUDE.md`, then `docs/build-plan.md`. Before touching sign-in, roles or limits, read `docs/security.md`.

## Testing on your phone (same Wi-Fi)

1. Find your laptop's LAN IP: `ipconfig getifaddr en0` (say `192.168.1.20`).
2. In `.env`, replace `127.0.0.1` with that IP in `VITE_SUPABASE_URL`, `VITE_API_URL`, `APP_BASE_URL`, and set `STORAGE_PUBLIC_ENDPOINT=http://192.168.1.20:55321/storage/v1/s3`.
3. Restart `pnpm dev` and open `http://192.168.1.20:5173` on the phone.

Photos, voice-note files and typing work this way. **Recording in the browser needs HTTPS** (phones block the microphone on plain http), so over the LAN the app offers "upload a voice note" instead. Recording is tested on the laptop and in Playwright.
