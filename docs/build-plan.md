# Build plan

Milestones, built in order. Each one ends with something the founder can run and click through. Do not start a milestone until the previous one meets its acceptance criteria and `docs/progress.md` says so.

The dossier's build order applies: permissions first, then uploads, transcripts and timeline, then outline and chapters, then audio and approval, then export and production, then hardening. "Start with the route through which one real group can finish one correct book."

## When to build what (ties to the founder roadmap)

| Milestones | Build during | Why |
| --- | --- | --- |
| M0–M3 | Roadmap Phases 1–2 | Collecting memories and transcripts helps even while books are still assembled by hand |
| M4–M6 | After Gate 1 (people have paid) | The AI drafting work is only worth it once demand is proven |
| M7–M9 | Roadmap Phase 3, once TBD-02 (audio) is decided | Export format depends on the audio decision |
| M10 | When the first paid orders run through the app | Needs TBD-01 (market) and TBD-11 (payments) |
| M11 | Before roadmap Phase 4 (scaling) | |

## Definition of done (every milestone)

- Acceptance criteria below are met and covered by automated tests where possible.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` pass locally and in CI.
- New tables have RLS and tests proving cross-project isolation.
- `docs/progress.md` updated: what was built, how to try it, decisions taken, known issues.
- No secrets committed. No `TODO` without an issue note in `progress.md`.

---

## M0 — Foundations

Scope
- pnpm workspace: `apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `e2e/`. TypeScript strict, ESLint, Prettier, Vitest.
- Supabase CLI project using the existing migration in `supabase/migrations/`; `supabase/seed.sql` with one staff user, one organiser, two contributors, one demo project.
- `packages/shared`: enums mirrored from SQL, zod schemas for env config, provider interfaces (`ObjectStore`, `Transcriber`, `TextModel`, `Mailer`, `PaymentProvider`) with `mock`/`console` implementations.
- `apps/api`: Hono app with `/health`, error handler, request ID, zod validation helper. Runs locally.
- `apps/worker`: loop that calls `claim_next_job`, heartbeats, dispatches by operation, calls `complete_job` / `fail_job`, sweeps with `fail_exhausted_jobs`. One no-op operation `system.ping`.
- `apps/web`: Vite React app shell, router, Supabase client, TanStack Query, basic layout, accessible base styles.
- `pnpm dev` runs all three; GitHub Actions workflow runs lint, typecheck, unit tests, and a Supabase-backed integration job.

Acceptance
- Fresh clone → `pnpm install`, `supabase start`, `supabase db reset`, `pnpm dev` works using only `.env.example` names.
- `supabase/tests/rls_and_queue_smoke.sql` passes against local Supabase.
- A test proves every SQL enum value matches its TypeScript mirror.
- Enqueue `system.ping` via a script → worker marks it `succeeded`. Kill the worker mid-job → after lease expiry another worker finishes it.

## M1 — Accounts, projects, invitations (screens 1–2)

Scope
- Email sign-in (magic link or OTP) via Supabase Auth; first-run 18+ attestation and display name.
- API middleware: verify JWT, load membership/role, zod body validation, audit writer, typed errors (404 for non-members).
- Project state machine in `packages/shared` (allowed transitions + who may trigger each) and `POST /projects/:pid/transition`.
- Screen 1 Create a book; screen 2 People and invitations (invite, copy link, resend, withdraw, revoke member, people-in-the-story list).
- Invite tokens: 32 random bytes, only SHA-256 stored, single use, expiry (default 14 days).

Acceptance
- Convert the SQL smoke test into automated assertions; add tests: non-member gets 404 on every project route; contributor cannot invite; withdrawn/expired/used token reveals nothing; revoked member loses access immediately.
- Every write creates an `audit_events` row.
- Playwright: organiser creates a book and invites; contributor claims on a 390 px wide viewport.

## M2 — Memories and uploads (screen 3)

Scope
- `POST /uploads` → presigned PUT for one random key with size cap; browser computes SHA-256, uploads with progress, calls `/complete`.
- `asset.verify` job: head object, sniff real type from magic bytes, confirm size and hash, read image dimensions/EXIF date or audio duration; `ingested` or `rejected` with a reason.
- `asset.preview` job: resized JPEG/WebP preview as a derived asset (`sharp`); originals untouched.
- In-browser voice recording (MediaRecorder) with playback and re-record; uploaded like any other asset.
- Contribution draft editor: context prompts, "I don't remember", "Keep this out of the book", autosave with `version` (409 on stale), submit.
- Presigned GET endpoint for viewing, with visibility checks.

Acceptance
- A draft survives reload and offline-then-online; another member cannot see it; after submit the organiser can.
- Oversize file, wrong real type, and checksum mismatch are rejected with clear messages.
- Upload interrupted at 50% can be retried without creating orphan contributions.
- Playwright on mobile viewport: add one photo + one recorded memory, submit.

## M3 — Transcription and corrections

Scope
- `audio.transcode` (FFmpeg → speech-friendly format for the provider) and `transcribe` jobs using the `Transcriber` interface (`mock` now; real provider after TBD-06).
- Hints: people names and places from the project sent to the transcriber.
- Transcript view: segments with timestamps, play a segment, edit text, uncertain words highlighted, "Confirm my transcript".
- Correction endpoint with optimistic concurrency; corrections never overwrite `original_text`.

Acceptance
- Each segment links to its recording and exact time range; playback of a segment starts at the right time.
- Speaker correction updates `text` only; history visible.
- Worker restart during transcription leads to exactly one transcript (idempotent).

## M4 — Claims, timeline and questions (screen 4)

Scope
- Prompt file `extract-claims.v1.md`; `extract.claims` job per `docs/ai-pipeline.md`, with excerpt verification and metadata-only date handling.
- Deterministic conflict detection → `disputed` claims + questions to the relevant authors.
- Timeline screen (grouped events, date precision wording, status badges, sources one tap away).
- Editor tools: edit claim, merge duplicates (marks `corroborated`), resolve (single account / approximate / both perspectives / exclude), accept or ignore suggested new people.
- Questions inbox for contributors.

Acceptance
- With `MockTextModel` fixtures: a claim whose excerpt is not in its source is dropped and logged; an EXIF-only date lands as `unresolved`.
- Two contributions with conflicting months produce one `disputed` claim and two questions.
- Resolution records who decided and how; any later edit to that claim calls `invalidate_dependants`.

## M5 — Outline (episodes)

Scope
- `outline.propose` job; code checks from the AI doc (count, IDs exist and approved, reuse rules, gaps).
- Outline editor: reorder, rename, move claims/photos/audio candidates between episodes, add gap questions.
- Organiser approval → project `OUTLINE_APPROVED`; editing after approval creates a new outline version.

Acceptance
- Outline referencing an unapproved or unknown claim is rejected before saving.
- Approval is tied to the outline version; a new version shows "needs approval again".

## M6 — Chapters and review (screen 5)

Scope
- `chapter.draft` and `chapter.check` jobs with prompt files; credit reservation on draft.
- Chapter review screen: passages with source links, check results (high-severity blocks `in_review`), comments, version history, editor revisions with `base_version` (409 on stale).
- Contributor review: highlights of their portrayal and attributed quotes; Approve / Object (reason, sensitive flag).
- `apps/worker/eval/` fixtures and `pnpm eval` report.

Acceptance
- Every saved passage links to approved claims of its episode (enforced server-side, not just by the model).
- The checker flags an inserted fictional detail (e.g. "It was raining") in a test fixture.
- Two editors saving from the same base: second gets 409 and a reconcile view.
- An open sensitive objection appears as a blocker on the edition screen (stubbed until M9).
- `pnpm eval` runs on the fixtures and writes a summary to `progress.md`.

## M7 — Audio tracks (screen 6)

Scope
- Clip selection from transcript segments (start/end), treatment choice, assignment to an episode.
- `audio.process` job: FFmpeg trim, gentle noise reduction only if enabled, loudness normalisation to the TBD-13 target, output MP3 as a new derived asset; record sha256, duration, measured LUFS.
- Speaker approval of their own voice, bound to the processed file's checksum. Playback is explicit, never autoplay.

Acceptance
- Original audio asset is never modified; processed track is a separate asset.
- Re-processing with the same inputs produces the same checksum (deterministic settings, pinned FFmpeg version noted).
- Changing a trim invalidates the speaker approval.

## M8 — Layout and proofs

Scope
- Theme as versioned config (`classic@1`): page types, photo slots, word limits, typography, narrative voice settings, audio cue style ("press 3").
- `render.proof`: HTML preview pages in the web app (screen proof).
- `render.print`: interior PDF and cover PDF via the TBD-08 renderer with trim, bleed, safe area and page-count multiple from print spec config.
- Effective resolution check per placed photo (pixels ÷ placed inches); low-resolution images force a choice (smaller, replace, accept with note, exclude).

Acceptance
- Interior page count is a multiple of the configured number; every chapter page shows its button number.
- A deliberately low-resolution test photo triggers the choice and the acceptance is recorded.
- Rendering the same edition twice produces byte-identical PDFs, or the differences are documented (fonts embedded, timestamps fixed).

## M9 — Edition freeze and export (screen 7)

Scope
- "Create candidate edition": snapshot refs (chapter revisions, assets, tracks with checksums, theme, print spec, approvals).
- Blockers list: missing consents, stale approvals, open sensitive objections, unapproved tracks, failed print checks.
- Organiser approval only when blockers are empty.
- Wire `invalidate_dependants` into every endpoint that changes a source (contribution revision, transcript correction, claim edit, consent withdrawal, chapter revision, track change).
- `edition.export` job builds the production package:
  `edition-manifest.json`, `interior.pdf`, `cover.pdf`, `tracks/01.mp3 … 06.mp3`, `button-map.json`, `checksums.sha256`, `assembly-checklist.pdf`.

Acceptance
- Editing any included source after approval marks the edition `invalidated` with a reason, and export is refused.
- Export package checksums verify with `sha256sum -c`.
- The manifest lists project, edition, chapter order, track filenames, speaker credits, durations and checksums.

## M10 — Production, orders and delivery (screen 8)

Scope
- Staff production queue: approved editions, orders, statuses.
- Orders with the `PaymentProvider` adapter (TBD-11); webhook endpoint idempotent on `provider_ref`; payment never moves an edition into production by itself.
- Unit registration with serial; assembly view shows project, order, edition and unit IDs before loading; record loaded checksums per button.
- QA checklist (page order, crop, colour, binding, button labels, every track, volume, power); `qa_passed` only if every loaded checksum matches the manifest and every item is recorded.
- Shipment tracking; customer digital preservation export (approved tracks + PDF + manifest).

Acceptance
- Replaying the same payment webhook ten times creates one payment state change.
- A unit with one mismatched track checksum cannot pass QA.
- Every staff action is in `audit_events`.

## M11 — Hardening

Scope and acceptance (from the dossier's release gates)
- Load: 20 simultaneous active contributors and a separate burst of 100 uploads with recorded file sizes and network profile.
- p95 under 750 ms for ordinary API operations (excluding uploads and AI), measured from the intended user region.
- Failure drills: provider timeout, worker restart, duplicate submission, stale edit, expired invitation, storage quota — no accepted contribution lost.
- Restore: database and media restored into a separate project, app works against it.
- Cost report: monthly infrastructure and per-book processing cost from `jobs.cost_micros` and provider bills, compared with the dossier's assumptions.
- Accessibility pass (keyboard, labels, contrast, text scaling, touch targets) on all eight screens.
- Security review: RLS tests across all tables, no secrets in client bundle, presigned URLs absent from logs, rate limits on claim/upload endpoints.

## M12 — Security layers

Before anything public. Details and open items: `docs/security.md`.

Scope
- Staff authenticator codes, enforced by the API and by `is_staff()`.
- Shared rate limits, body limit, timeouts, security headers, Content Security Policy.
- Least-privilege database logins, read-only browser roles, append-only audit trail.
- Worker: no root, limits on media tools, no network for the PDF browser, daily AI cap per book.
- Removed files leave storage; an organiser can delete a book.
- CI: pinned actions, read-only token, CodeQL, Dependabot, dependency audit.

Acceptance
- A staff account without its authenticator code reads nothing through the API or directly from Supabase.
- Limits hold across two API instances; oversized bodies get 413.
- Audit rows cannot be changed; the API login cannot alter tables or make staff.
- The page policy stops an injected script in the built app.
- `/security-review` has no open high or medium finding.

## M13 — Design foundation

Scope
- Astryx as the only source of app controls, with our colours and type in one file (`apps/web/src/theme/katha.source.ts`).
- The two-ink look (P-09) on every screen; new landing, sign-in, welcome and invitation screens.
- Shared pieces and the everyday screens moved to Astryx. Chapter, Outline, Timeline, Edition, Proof, Order and Production keep their old styles for now.

Acceptance
- Accessible names unchanged; 44 px targets; AA contrast in light and dark; no sideways scroll at 390 px (`a11y.spec.ts`, `contrast.spec.ts`).
- Page size before and after is written down in `docs/progress.md`.

## M14 — Public sample and book request

Scope
- Signed-out landing page and `/sample`: a fictional book laid out by the real print code. No account, no database, no API.
- `/request`: one form makes the book, the invitations and a call to arrange. `/production/calls`: staff set the time and link.

Acceptance
- `/` and `/sample` send no request to our servers.
- The same form sent twice makes one book. Outsiders get 404. Only staff can set a call. Meeting links only from known hosts.

## M15 — Group call to private drafts

Scope
- Staff paste a transcript (`Name: words`, `.vtt`, `.srt`), say who each speaker is, and confirm that everyone agreed to be recorded.
- Each member gets only their own words as private drafts, checks them and submits them. From there the existing steps are unchanged.
- Words only, not audio: button tracks still come from individual voice notes.

Acceptance
- Refused without consent, for non-members, and for a speaker nobody answered for. Repeating it makes no second copy.
- Drafts are invisible to staff, the organiser and other members until submitted. The transcript is not stored or logged.
- After extraction a feeling belongs to the person who said it.

## M16 — Real email

Scope
- Resend behind the `Mailer` interface. Invitation, request received, call arranged or cancelled, words ready to check.

Acceptance
- If email fails, the work is kept, the invite link is still shown once, and the screen says the email did not go out.
- No address, link or body in the new log lines.
