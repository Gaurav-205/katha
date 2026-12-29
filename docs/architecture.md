# Architecture

A small application with one background worker. No microservices.

```mermaid
flowchart TD
  U[Organiser and contributors<br/>mobile web] --> W[apps/web<br/>React + Vite]
  W -->|reads, RLS| DB[(Supabase Postgres)]
  W -->|all writes| API[apps/api<br/>Hono]
  W -->|presigned PUT/GET| S3[(Private object storage)]
  API --> DB
  API --> AUTH[Supabase Auth]
  API -->|sign one key| S3
  API -->|enqueue| JOBS[(jobs table)]
  WK[apps/worker<br/>Node + FFmpeg] -->|claim with lease| JOBS
  WK --> S3
  WK --> DB
  WK --> AI[Transcription + text model<br/>adapters]
  DB --> EXP[Edition export<br/>PDFs + tracks + manifest]
```

## Repository layout

```
apps/
  web/        React + Vite + TS. Routes, screens, hooks, components.
  api/        Hono app. routes/, middleware/ (auth, zod, audit), services/, adapters/.
  worker/     Job runner. jobs/<operation>.ts, adapters/, media/ (ffmpeg), render/ (pdf).
packages/
  shared/     zod schemas, TS types, enums mirrored from SQL, constants, provider interfaces.
supabase/
  migrations/ SQL migrations (source of truth for data).
  seed.sql    Local seed: staff user, one demo project, sample assets metadata.
  tests/      RLS and function tests.
docs/         Specs (read by Claude Code).
e2e/          Playwright tests.
```

## Request flow and authorisation

1. Browser signs in with Supabase Auth (email magic link or OTP). Contributors confirm they are 18+ on first sign-in (`profiles.adult_attested_at`).
2. Reads: the web app queries Supabase directly with the user's JWT. RLS policies allow `select` only to project members (and staff), and hide other contributors' private drafts.
3. Writes: the web app calls the API with `Authorization: Bearer <supabase access token>`. API middleware:
   - verifies the JWT (Supabase JWKS or `auth.getUser`),
   - loads the caller's membership and role for the `projectId` in the route,
   - validates the body with the zod schema from `packages/shared`,
   - performs the write with a server-side client (service role), inside a transaction where needed,
   - writes an `audit_events` row,
   - returns typed JSON. Errors: `400` validation, `401` unauthenticated, `403` not allowed, `404` not found **or not a member** (do not leak existence), `409` stale version or illegal state transition, `422` business rule (with a reason code).
4. RLS has no insert/update/delete policies for the `authenticated` role. Even if the browser tries a direct write, Postgres refuses it.

### API surface (initial)

All under `/v1`. `:pid` is a project ID; every handler re-checks membership.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| POST | /projects | any signed-in adult | Create project (step 1) |
| POST | /requests | any signed-in adult | Book, invitations and a call request in one step (safe to repeat) |
| POST | /projects/:pid/calls/:id/schedule · /cancel | staff | Arrange the group call; emails the members |
| POST | /projects/:pid/calls/:id/import | staff | Transcript to private drafts, one set per person. Only this route takes up to 2 MB |
| PATCH | /projects/:pid | organiser | Edit brief (version check) |
| POST | /projects/:pid/transition | role depends on target | Move project status (server validates the state machine) |
| POST | /projects/:pid/invitations | organiser | Create invite, returns link once |
| POST | /invitations/claim | signed-in adult | Claim by token |
| POST | /projects/:pid/invitations/:id/resend · /withdraw | organiser | |
| DELETE | /projects/:pid/members/:uid | organiser | Revoke |
| POST | /projects/:pid/uploads | member | Request presigned PUT for one new asset key |
| POST | /projects/:pid/assets/:aid/complete | uploader | Verify size, MIME, SHA-256; mark `ingested`; enqueue preview/transcode |
| GET | /projects/:pid/assets/:aid/url | member with visibility | Short-lived presigned GET |
| POST/PATCH | /projects/:pid/contributions[/:cid] | author | Draft save (version check) |
| POST | /projects/:pid/contributions/:cid/submit | author | Submit |
| PATCH | /projects/:pid/transcripts/:tid/segments/:sid | speaker or editor | Correct a segment |
| POST | /projects/:pid/jobs | editor (some organiser) | Enqueue operation; returns job ID |
| GET | /projects/:pid/jobs/:jid | member | Job status (poll only while active) |
| POST/PATCH | /projects/:pid/claims[/:id] | editor | Edit, resolve, exclude |
| POST | /projects/:pid/questions/:qid/answer | assignee | Answer |
| POST | /projects/:pid/outlines/:oid/approve | organiser | Approve outline |
| POST | /projects/:pid/chapters/:eid/revisions | editor | Save revision (base version check) |
| POST | /projects/:pid/reviews | member | Approve or object (target + version) |
| POST/PATCH | /projects/:pid/audio-tracks[/:id] | editor | Select clip, trim, request processing |
| POST | /projects/:pid/editions | editor | Create candidate edition (snapshot) |
| POST | /projects/:pid/editions/:id/approve | organiser | Approve if no blockers |
| POST | /projects/:pid/editions/:id/export | production | Enqueue export package |
| POST | /orders/:oid/units | production | Register a physical unit + serial |
| POST | /units/:uid/qa | production | Record unit QA |
| POST | /webhooks/payments/:provider | provider | Idempotent payment events |

## Web design system

- Controls come from Astryx (`@astryxdesign/core`). Our colours, type and small changes are in `apps/web/src/theme/katha.source.ts`; run `pnpm theme` in `apps/web` after editing it. CI fails if the built files are out of date.
- CSS layers, weakest first: `reset, legacy, astryx-base, astryx-theme`. Old styles live in `legacy`, so they cannot override a component.
- Two inks (P-09): green for what people read, red only for what they press. Words that end up in the book use the book's typeface (`--book`). Lines and space separate things, not cards and shadows.
- Sign-in, welcome and invitation share one layout, `components/Doorway.tsx`.
- Fonts are ours (`src/theme/fonts/`), cut down to the letters we use.
- React Bits components are for the public pages only. Notices: `THIRD_PARTY_NOTICES.md`.
- `/` and `/sample` are static: the sample book is data in the web app (`src/sample/block-c.ts`), never a real project.

### What a visitor downloads

- `lib/session-store.ts` knows who is signed in without the Supabase client. The client loads only for someone with a saved sign-in, or on a screen that needs it. Do not import `lib/supabase` or `@storybook/shared` schemas from `main.tsx`, `App.tsx`, `lib/session.tsx` or `routes/Home.tsx`.
- `lib/zod-setup.ts` must stay the first import in `main.tsx`: the page policy forbids the code zod would otherwise generate.
- `unused-css.ts` removes Astryx classes that no script of the build mentions. Never build an Astryx class name from pieces.

## Email

- `Mailer` in `packages/shared`, `ResendMailer` in the API. All texts are in `apps/api/src/lib/mail.ts`.
- Mail goes out after the database work is saved, through `trySend`. A failure never undoes the work: the answer says `emailed: false` and the screen tells the person.
- An email to someone who has not joined never contains text a user wrote, so the form cannot be used to send messages to strangers.

## Storage

- Interface `ObjectStore` in `packages/shared`: `presignPut(key, contentType, maxBytes, ttl)`, `presignGet(key, ttl)`, `head(key)`, `getStream(key)`, `put(key, body)`, `delete(key)`.
- Implementation `S3ObjectStore` using `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` against an S3-compatible endpoint: Supabase Storage's S3 endpoint locally and in the pilot, Cloudflare R2 later. Swap by env only.
- One private bucket `storybook-private`. Keys: `projects/{projectId}/{assetId}/{original|preview|processed}.{ext}`; asset IDs are random UUIDs; never put names or emails in keys.
- Upload flow: API creates `assets` row (`pending_upload`) → returns presigned PUT (TTL 10 min, size cap by kind) → browser uploads → browser calls `/complete` with SHA-256 it computed → API `head`s the object, reads the first bytes to sniff the real type, verifies size and hash (worker job for large files) → `ingested` or `rejected`.
- Size caps (config): photo 25 MB, audio 100 MB (about 1 hour), document 20 MB.
- Downloads: presigned GET with TTL ≤ 5 min, created only after the API checks membership, visibility and deletion status. Never cache private media publicly.
- Deletion: `assets.status = 'deleted'` and object removal by a worker job; retention rules follow `decisions.md`.

## Jobs and the worker

- `jobs` table with states `queued → running → succeeded | failed | cancelled`.
- Enqueue only through `enqueue_job(...)` SQL function: inserts with `idempotency_key`; on conflict returns the existing job; atomically reserves `projects.generation_credits` when `credit_cost > 0`.
- Worker loop: `claim_next_job(worker_id, lease_seconds, operations[])` uses `FOR UPDATE SKIP LOCKED`; heartbeats extend the lease while running; on crash, an expired lease makes the job claimable again. `attempts < max_attempts` with exponential backoff via `run_after`. After the final failure the job is `failed` and visible to staff.
- Each handler: `async (job, ctx) => output` where `ctx` has db, store, ai adapters, logger, `progress(pct, note)`. Handlers must be idempotent: writing the same output twice is harmless.
- Record `provider`, `model`, `cost_micros` and token/second counts on every AI job.
- Concurrency: default 1 render/audio job at a time, 2 AI jobs at a time; configurable.

Operations (initial): `asset.verify`, `asset.preview`, `audio.transcode`, `transcribe`, `extract.claims`, `outline.propose`, `chapter.draft`, `chapter.check`, `audio.process`, `render.proof`, `render.print`, `edition.export`, `asset.delete`.

## Editions and invalidation

- An edition is a snapshot: chapter revision IDs and versions, asset IDs and checksums, track IDs and checksums, theme ID and version, print spec, approvals in force. Stored as JSONB plus foreign keys for the important parts.
- Approvals (`reviews` and `consents`) point at a target and the target's version.
- When a source changes (contribution revision, transcript correction, claim edit, consent withdrawal, chapter revision, track change), the API calls `invalidate_dependants(project, target_type, target_id)` which marks affected approvals stale and any `candidate`/`approved` edition including them as `invalidated` with a reason. Only `approved` editions export.

## Security checklist

- RLS enabled on every table; tests prove a member of project A cannot read anything in project B and cannot read others' drafts.
- The Supabase secret (service-role) key is used by tests only; no server has it. The API and worker sign in to Postgres as `katha_api` and `katha_worker`.
- Invitation tokens: 32 random bytes, URL-safe; only SHA-256 stored; single use; expiry enforced server-side.
- Rate limit every change, and tightly where it costs money or emails people. Details: `security.md`.
- No PII in logs; no presigned URLs in logs; redact tokens.
- Content Security Policy on the web app; no third-party analytics on private screens in the pilot.
- Backups: Supabase PITR or daily dumps + storage bucket copy; a restore into a separate project is part of M11.

## Environments

- `local`: Supabase CLI (Docker), API via `wrangler dev` or Node adapter, worker via `tsx`, mock AI/email/payment providers.
- `staging`: real Supabase project + storage, real AI providers with low limits, test payment keys.
- `production`: later. Separate keys, separate bucket.

Env variable names are listed in `.env.example`. Never commit real values.
