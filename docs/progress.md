# Progress

Claude Code updates this file at the end of every session. Newest entry first.

## Current state

- Current milestone: M10 — Production, orders and delivery (done with the mock payment provider, awaiting founder review). Founder chose to build past Gate 1 (decisions.md, 2026-11-14).
- Next milestone: M11 — Hardening
- Blocked by: nothing for local work. TBD-12 (email provider) before invites go to production.

## Milestone status

| Milestone | Status | Finished | Notes |
| --- | --- | --- | --- |
| M0 Foundations | done | 2026-11-14 | Awaiting founder review and `/verify M0` |
| M1 Accounts, projects, invitations | done | 2026-11-14 | Awaiting founder review and `/verify M1` |
| M2 Memories and uploads | done | 2026-11-14 | Awaiting founder review and `/verify M2` |
| M3 Transcription and corrections | done | 2026-11-14 | Mock transcriber only (TBD-06). Awaiting `/verify M3` |
| M4 Claims, timeline, questions | done | 2026-11-14 | Mock text model only (no real model call yet). Awaiting `/verify M4` |
| M5 Outline | done | 2026-11-14 | Mock text model. Awaiting `/verify M5` |
| M6 Chapters and review | done | 2026-11-14 | Mock text model; `pnpm eval` on fixture replies. Awaiting `/verify M6` |
| M7 Audio tracks | done | 2026-11-14 | FFmpeg 9.0.2 pinned in notes; TBD-13 loudness default. Awaiting `/verify M7` |
| M8 Layout and proofs | done | 2026-11-14 | TBD-08/09 defaults; PDFs intermediate until printer preflight. Awaiting `/verify M8` |
| M9 Edition freeze and export | done | 2026-11-14 | TBD-02 undecided: exports tracks + button-map.json only. Awaiting `/verify M9` |
| M10 Production, orders, delivery | done | 2026-11-14 | Mock payments (TBD-11), placeholder price/currency (TBD-01). Awaiting `/verify M10` |
| M11 Hardening | not started | | |

<!-- eval:start -->
## Latest eval

Eval 2026-11-13: all checks passed (text model: mock, using fixture replies)

**Block C hostel (fictional)** (block-c.json)
- PASS claims kept are exactly the supported ones (4 kept)
- PASS unsupported claims dropped (invented detail, unowned feeling) (excerpt not found in its source; feeling without the person who reported it)
- PASS date only from photo metadata is unresolved
- PASS "keep this out of the book" memory not extracted
- PASS nickname (alias) and Hinglish excerpt kept
- PASS two people disagreeing on the month is found as a conflict (1 found)
- PASS checker flags the passage with invented weather and feelings ("raining" needs a fact that says it.; "felt" needs a fact that says it.; "nervous" needs a fact that says it.)
<!-- eval:end -->

## Known issues

- Seed creates 4 users, so the smoke test's unasserted "profiles auto-created" line prints 7, not 3. Harmless.
- Worker runs one job at a time; `WORKER_AI_CONCURRENCY` / `WORKER_MEDIA_CONCURRENCY` are parsed but unused until M2+ adds real jobs.
- API runs on Node via `@hono/node-server`, not `wrangler dev`. Cloudflare Workers deployment is not set up yet.
- Rate limit on invite claim is in-memory per API instance (10/min per user). Move to shared storage before running several instances (M11).
- No contribution revision history: the schema has no revisions table, so an edit after submit bumps `version` and calls `invalidate_dependants('contribution', id)`. If the founder wants a visible history of a memory's text, that needs a new migration.
- Storage cleanup: removed, rejected and never-finished uploads stay in the bucket (rows marked `deleted`/`rejected`/`pending_upload`). An `asset.delete` cleanup job is still to do.
- Browser recording needs HTTPS. Over plain http on a LAN phone, the recorder falls back to "upload a voice note"; real-phone recording is not yet tested (needs an HTTPS dev setup or staging).
- Playwright replaces the microphone with a Web Audio tone: Chromium's fake device hangs on macOS behind the system microphone permission.
- HEIC photos are not accepted (iPhones usually convert to JPEG when picking from the browser).
- The worker reads a whole file into memory to hash it (max 100 MB). Fine for one worker; stream it if memory gets tight.
- Transcripts: editors can correct through the API, but the read-only memory view has no correct button yet (speakers have the full UI). Organisers can read, not correct (per architecture).
- Real transcription provider not chosen (TBD-06); see `docs/transcription-providers.md`.
- Claims: extraction runs with `SentenceMockTextModel` locally (one claim per sentence) and fixture `MockTextModel` in tests. No `AnthropicTextModel` yet: the founder asked to review `apps/worker/prompts/extract-claims.v1.md` before any real model call (TBD-07).
- Conflict detection only compares `event` claims that share the same people. Duplicates with compatible dates stay separate until an editor merges them.
- Playwright: about 1 run in 8 had one flaky assertion under parallel load before fixes; after the invite-page fix and a second staff user, 7 consecutive full runs passed. Watch for it.
- Chapter editing in the UI edits passage text only (links stay as drafted); changing which facts a passage cites is API-only for now.
- `m4` re-extraction test failed once in about six full `pnpm test` runs (one claim instead of two after the first extraction); not reproduced since. Database test files now start with an empty job queue (`vitest.setup.ts`), which fixed two other cross-file interferences. Watch for it.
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

### 2026-11-14 — M10 — Production, orders and delivery
- Built: `packages/shared/src/orders.ts` (QA checklist items, allowed payment moves, address/order/unit/QA/ship schemas). Config `ORDER_PRICE_MINOR`, `ORDER_CURRENCY` (TBD-01 placeholders: ₹3,999 per copy). API `routes/orders.ts`: organiser orders copies of an approved edition (mock checkout, `provider_ref`); `POST /v1/webhooks/payments/mock` (signature checked; status moves only along `PAYMENT_MOVES`, so replays and late older events change nothing; provider events audited with no actor); staff-only `/v1/production/*` (404 for everyone else): start production (paid AND approved, exported edition; never payment alone), register unit serials, assembly view data (project, order, edition, serial), record loaded checksums per button, QA (passes only if every button's loaded checksum equals the manifest and all 8 checklist items are recorded and passed; reasons returned), ship with tracking, delivered. Project status follows: APPROVED_EDITION → IN_PRODUCTION → QA_PASSED → SHIPPED → DELIVERED, each audited. Web: `/books/:pid/order` (order form, status, digital copy download after shipping), `/mock-checkout/:oid` (test payment), `/production` for staff (queue, start, units, assembly view with large identifiers first, loaded checksums, QA checklist, ship, delivered; "Production" link in the header for staff).
- Tests added / passing: `pnpm test` 122/122 (3 M10 integration: 10× webhook replay → one state change, forged signature 401, late event ignored, payment does not start production; unpaid and invalidated editions cannot start, non-staff 404; one mismatched track blocks QA with a clear reason, missing checklist item blocks, then pass → QA_PASSED → ship → DELIVERED; every staff action audited). `pnpm test:e2e` 7/7. Lint, typecheck clean. Test isolation: `vitest.setup.ts` cancels leftover jobs per file; `db:smoke` clears editions/reviews/orders inside its rolled-back transaction.
- Open questions for the founder: TBD-01 market and TBD-11 payment provider (Razorpay vs Stripe) before real orders; real price per copy; shipping costs and taxes (none modelled yet).
- Next step: M11 hardening.

### 2026-11-14 — M9 — Edition freeze and export
- Built: server entry `@storybook/shared/edition` (`buildEditionSnapshot`: refs to outline, approved chapter revisions, the claims they cite, those claims' contributions and transcript segments, photos (with checksums) and tracks (version + checksum), approvals in force; blockers: chapter not approved, no track / not exactly one track approved by its speaker for the exact file, open sensitive objection, low-res photo without a decision). API `routes/editions.ts`: create candidate (snapshot + blockers), live blockers, organiser approve (zero blockers and snapshot still identical; moves CHAPTER_REVIEW/PROOF_REVIEW → APPROVED_EDITION, audited), staff export (only `approved`; invalidated editions refused with the reason), consent withdrawal (marks the track rejected and invalidates). Worker `edition.export`: re-checks chapter revisions and track checksums against the snapshot, renders interior + cover, copies tracks to `tracks/NN.mp3`, writes `button-map.json`, `edition-manifest.json` (project, edition, approver, theme, print spec, chapter order, track files, speakers, durations, checksums, files), `assembly-checklist.pdf`, `checksums.sha256`, all in one deterministic tar (`media/tar.ts`). `scripts/verify-package.mjs` checks a package on a laptop. Web screen 7 `/books/:pid/edition`: make candidate, "Still to do" blockers, approve disabled with reasons, tracks to listen to, export and download for staff.
- Invalidation wired and proven per endpoint (each test approves an edition, changes one source through the API, checks the edition is `invalidated` with a reason and that export is refused): contribution edit, transcript correction, claim edit, chapter revision, track trim, consent withdrawal, photo decision, asset removal. (Outline edits after approval and claim resolve/merge also call it.)
- How to try it: a book with every chapter approved and one speaker-approved track per chapter → Edition → Make a candidate → Approve → (staff) Export package → Download → `node scripts/verify-package.mjs package.tar`.
- Tests added / passing: `pnpm test` 119/119 (10 M9 integration: blockers + refusal + roles; approve → APPROVED_EDITION → export → manifest/tracks/button map → verify script and `shasum -c` pass; 8 invalidation cases). `pnpm test:e2e` 7/7 (long flow ends at the edition screen with blockers and a disabled Approve). Lint, typecheck clean.
- Decisions taken: TBD-02 still open, so the export has tracks + `button-map.json` only (no QR). Consents required in the pilot: the speaker's voice approval per track (other consent purposes in the schema are not yet collected; see open questions).
- Open questions for the founder: TBD-02 (buttons, QR, both). Which other consents must block an edition (photo publishing per person in the photo? story portrayal?) before the pilot.
- Next step: M10 production, orders and delivery (mock payments until TBD-01/11).

### 2026-11-14 — M8 — Layout and proofs
- Built: `packages/shared/src/theme.ts` (`classic@1` theme as versioned config: fonts, size, words per page, photo slots, 200 ppi minimum, narrative voice, chapter word budget, audio cue "Press N to hear this chapter"; `DEFAULT_PRINT_SPEC` = TBD-08/09 defaults 8 × 8 in, 3 mm bleed, 12.7 mm safe area, page multiple 4, placeholder spine 0.06 mm/page). `layout.ts` (`layoutBook`: title page, per chapter an opener with its button number, text pages split between passages, photo pages; effective resolution = pixels ÷ placed inches; low-resolution photos without a decision are held back and reported; blank pages pad to the multiple). `render-html.ts` (one deterministic HTML document: `print` with exact trim + bleed page boxes, `screen` scaled to the viewer with a proof banner; cover with back, spine, front). Server entry `@storybook/shared/book` (`loadBook` from the approved outline, pluggable photo source). Migration `20261114030000_photo_decisions.sql` (smaller / replace / accept-with-note / exclude, RLS). Worker `render.print` (Chromium via `playwright-core` prints interior + cover PDFs; refuses unapproved chapters and undecided low-res photos; `normalisePdf` fixes CreationDate/ModDate so the same content gives byte-identical PDFs; stored as `render` assets). API `GET /book`, `POST /photos/:aid/decision`, `POST /render/print`. Web `/books/:pid/proof`: whole book in a phone-friendly frame, photo choices, print files for staff. Chapter drafting now takes voice and word budget from the theme.
- How to try it: approve an outline → book page → Proof. Staff: "Make print files" once every chapter is approved.
- Tests added / passing: `pnpm test` 109/109 (3 unit layout: page multiple + button on every chapter page, low-res held back until a decision and decisions change layout, deterministic + escaped; 3 M8 integration with real Chromium: proof data with presigned photos and 404 for outsiders, print blocked until chapters approved and the low-res photo decided, acceptance recorded with note and who, PDF page count multiple of 4, byte-identical re-render). `pnpm test:e2e` 7/7 (long flow ends at the screen proof: six openers, "Press 1", page count multiple of 4). Lint, typecheck clean.
- Must check against the real printer (TBD-08/09): trim and bleed, safe area, spine width formula, colour profile (Chromium outputs RGB; most printers want CMYK or accept RGB with conversion), font embedding (system Georgia is embedded by Chromium; licence and availability on Linux workers need checking), minimum 200 ppi.
- Next step: M9 edition freeze and export.

### 2026-11-14 — M7 — Audio tracks
- Built: migration `20261114020000_voice_approval_checksum.sql` (`consents.target_sha256`). `packages/shared/src/audio.ts` (`AUDIO_SPEC` = TBD-13 default: −16 LUFS integrated, −1.5 dBTP, mono 44.1 kHz MP3 128 kbit/s, 40 ms fades; schemas). Worker `media/track.ts` (`makeTrack`: cut, gentle `afftdn` only if asked, fades, two-pass `loudnorm` with measured values, bit-exact MP3 without metadata, measures output LUFS) and `audio.process` job (new derived asset `track-<id>-v<version>.mp3`; records sha256, duration, measured LUFS, FFmpeg version in job output; stale versions skip). API `routes/tracks.ts`: create clip (editor/staff; chapter of approved outline; accepted recording from a submitted, not-kept-out memory; within the recording), trim (new version, clears processed file, `invalidate_dependants('audio_track')` marks the speaker's approval stale), speaker approve/reject bound to version + checksum (`publish_voice` consent). Web: "Audio for this chapter" on the chapter page: tracks with status, duration, LUFS, explicit players (book track and original to compare), trim, add clip from transcript segments, noise-reduction choice, speaker Approve my voice / Not this clip.
- Determinism: same original + settings → identical MP3 bytes on FFmpeg 9.0.2 (Homebrew, macOS arm64). A different FFmpeg version may give different bytes; record the version (it is in each job's output) and re-process on upgrade.
- How to try it: as a contributor add a memory with a voice note and submit; as staff on an approved outline's chapter page use "Add a clip"; as the contributor open the chapter and "Approve my voice".
- Tests added / passing: `pnpm test` 103/103 (3 M7 integration with real FFmpeg and storage: separate normalised MP3 within ±1 LU of −16, duration, original bytes and row untouched, FFmpeg version recorded; same trim → same checksum, approval bound to checksum, trim change → consent stale and re-approval needed, stale version 409; drafts/kept-out/past-end/non-editor refused). `pnpm test:e2e` 7/7 (long flow now includes a voice-only memory → clip for chapter 1 → speaker approves). Lint, typecheck clean.
- Open questions for the founder: listen on the real speaker module and confirm or change TBD-13.
- Next step: M8 layout and proofs.

### 2026-11-14 — M6 — Chapters and review
- Built: `packages/shared/src/chapter.ts` (contracts; `checkChapter`: links to this chapter's approved facts, capitalised names/numbers/months must be in linked facts or people, banned weather/inner-state words need a fact containing them, quotation marks only in remembered quotes with words from a quote fact, ±15% word budget). Prompts `chapter-draft.v1.md`, `chapter-check.v1.md`. Worker `chapter.draft` (links enforced inside validation; one credit reserved at enqueue, refunded on final failure; saves a draft revision, gap questions, queues the check) and `chapter.check` (deterministic + model check stored in `check_results`). API: draft (422 `no_credits`), revisions (new version per save, 409 with the latest text for reconcile, 422 for unlinked passages, invalidates reviews of the previous version), status (in_review needs a finished check with no high issue; approved needs no open sensitive objection), reviews (tied to the version in review), resolve objection, comments, `GET /blockers` (stub for the edition screen). Web screen 5 `/books/:pid/chapters/:eid`: passages with sources, check results inline, "About you" highlights and attributed quotes, approve/object (reason, sensitive), comments, version history, editor draft/edit/send/approve, reconcile view on 409. Invite page now explains the book before sign-in ("Sign in to join") instead of redirecting at once. Eval: `apps/worker/eval/` fixture project with the five traps; `pnpm eval` writes the "Latest eval" block in this file. Eval found and fixed a real gap: a feeling's owner must be named in the cited excerpt, not anywhere in the memory.
- How to try it: approve an outline → Outline → Open chapter (signed in as staff) → Draft this chapter → Send for review; as a contributor open the same chapter and Approve or Object.
- Tests added / passing: `pnpm test` 100/100 (new: 5 unit `checkChapter` incl. "It was raining"; 8 M6 integration: draft from approved facts with credit + check, cross-chapter link rejected with credit refund, no credits, raining flagged and blocks review, unlinked passages 422, two editors → 409 with latest text, sensitive objection blocks approval and appears in blockers until resolved, reviews stale after a new revision, outsiders 404). `pnpm test:e2e` 7/7 (outline flow extended: draft → check → review → sensitive objection blocks → resolve → approve). `pnpm eval` all checks pass. Lint, typecheck clean.
- Open questions for the founder: review `chapter-draft.v1.md` and `chapter-check.v1.md` with the extraction prompt before a real model is wired (TBD-07).
- Next step: M7 audio tracks.

### 2026-11-14 — M5 — Outline
- Built: `packages/shared/src/outline.ts` (contracts + `checkOutline`: exact chapter count from `projects.episode_count`, claims exist/approved/used once, people/photos/segments belong to the book; missing photos or facts reported as gaps). Prompt `apps/worker/prompts/outline.v1.md`; worker `outline.propose` runs the checks inside validation (one retry, then fail: nothing invalid saved); dev mock spreads approved facts over six chapters. API: `POST /outline/propose` (idempotent per approved-facts fingerprint + prompt + model), `PUT /outline` saves a whole NEW version (baseVersion must be latest → 409; checks → 422; gap questions; editing an approved outline calls `invalidate_dependants('outline')`), `POST /outlines/:oid/approve` (organiser only, latest version only, re-checks facts, moves FACT_REVIEW → OUTLINE_APPROVED). Web `/books/:pid/outline`: six cards (title, one-line summary, people, photos, facts), suggest, edit (rename, reorder, move facts between chapters, place unused facts), save as new version, approve; organiser button on the book page to stop collecting and check facts.
- How to try it: organiser → book → "Stop collecting and check the facts" → Timeline → Find facts → staff approves facts → Outline → Suggest an outline → Approve.
- Tests added / passing: `pnpm test` 87/87 (new: 2 unit `checkOutline`; 5 M5 integration: proposal uses approved facts only, bad proposal retried then nothing saved, save checks + versions + 409 + approval tied to version + needs approval again + invalidation, approval re-checks facts, RLS). `pnpm test:e2e` 7/7 (new: facts → six-chapter outline → approve → edit → version 2 needs approval). Lint, typecheck clean.
- Open questions for the founder: none new.
- Next step: M6 chapters and review.

### 2026-11-14 — M4 — Claims, timeline and questions
- Built: prompt file `apps/worker/prompts/extract-claims.v1.md` (no-invention rules verbatim, JSON contract); shared zod contracts `packages/shared/src/ai.ts`; worker `generateJson` (parse + zod, one retry with the error, then permanent failure), `verifyClaims` (excerpt must be in the named source, ids only from input, quotes must be in the source, feelings need the author or a person named in the source, any date not found in someone's words → metadata-only → `unresolved`), `extract.claims` job (re-extraction replaces untouched claims; kept-out memories skipped; new people → `person_suggestions`), deterministic conflict detection (same people + similar words + non-overlapping dates or different places → one `disputed` claim holding both accounts, a neutral question to each author). Migration `20261114010000_claims_accounts.sql` (`claim_sources.account`, `claims.prompt_version`, `claims.origin_contribution_id`, `person_suggestions` with RLS). API: `POST /extract`, claim edit/approve/resolve/merge, person suggestion accept/ignore, question answer; every change audited and calls `invalidate_dependants`. Web screen 4 `/books/:pid/timeline`: questions for you first, facts grouped by year with "around …" date wording and status badges, sources and both accounts one tap away, editor tools (approve, resolve with the four options, edit, merge), suggestions.
- How to try it: as organiser, open a book → Timeline and questions → Find facts in submitted memories. Resolving needs an editor: sign in as `staff@storybook.test` (code in Mailpit).
- Tests added / passing: `pnpm test` 80/80 (new 5 M4 integration: fixture traps (bad excerpt, unknown person, unowned feeling dropped and logged; EXIF-only and ungrounded dates `unresolved`; suggestions), bad JSON retried once then failed, conflicting months → one disputed claim + two questions + RLS on questions + answer rules + resolution recorded + later edit invalidates an edition, single_account/merge/corroborate/suggestion accept, re-extraction and permissions). `pnpm test:e2e` 6/6 (new: two phones disagree on the month → disputed claim with both accounts → contributor answers → staff resolve with a wider date). Lint, typecheck clean.
- Decisions taken: founder override of the Gate 1 timing (decisions.md).
- Open questions for the founder: review `apps/worker/prompts/extract-claims.v1.md` before a real model is wired (TBD-07: provider/model and API key in `.env`).
- Next step: M5 outline.

### 2026-11-14 — M3 — Transcription and corrections
- Built: worker `audio.transcode` (FFmpeg → bit-exact 16 kHz mono FLAC as a derived asset; original untouched) and `transcribe` (Transcriber interface, `MockTranscriber` makes one segment per 4 s; hints = people names/aliases + places from submitted memories and the speaker's own). Accepted recordings flow verify → transcode → transcribe automatically. Migration `20261114000000_transcript_history.sql`: unique transcript per (recording, provider, model) and `transcript_segment_edits` history with RLS matching the segment. API: `PATCH /transcripts/:tid/segments/:sid` (speaker or editor/staff; updates `text` only; version → 409; history row; resets confirmation; `invalidate_dependants`), `POST /transcripts/:tid/confirm` (speaker only). Web: recording with transcript, ▶ per segment plays exactly its time range, uncertain words highlighted, Correct (markers removed in the editor), "Corrected N times" history with the original words, Confirm my transcript. Fix found by the e2e test: browsers label `.webm` voice notes as `video/webm`, which the screen refused; now mapped (`declaredAudioType`), the worker still rejects real video.
- Research: `docs/transcription-providers.md` compares Sarvam, Deepgram and ElevenLabs (price, hints, Hindi/Hinglish, retention, training), with unverified items marked and a test plan for TBD-06. Not integrated.
- How to try it: `pnpm dev`; in a book, add a person (e.g. Arjun) on People; add a memory; record or upload a voice note; the transcript appears in a few seconds under the player.
- Tests added / passing: `pnpm test` 75/75 (new: transcript helpers, mock transcriber, `declaredAudioType`; 8 M3 integration: speech copy + segments cover the recording + hints marked, deterministic FLAC, 3 concurrent runs + re-run → one transcript, worker dies after saving → retry finishes with one transcript, correction updates text only + history + 409, draft transcript private, after submit others read but only speaker/editor correct, confirm rules, outsiders 404 + audit). `pnpm test:e2e` 5/5 (new: upload 9 s voice note on phone → highlights → segment 0:04–0:08 plays and stops at 8 s → correct → history → confirm). Lint, typecheck clean.
- Decisions taken: none on TBDs. Transcription runs on drafts too, so speakers can fix words before submitting.
- Open questions for the founder: TBD-06 provider (run the test plan in the note); TBD-03 launch language. Build plan holds M4–M6 until Gate 1 — confirm whether to continue.
- Next step: `/verify M3`. Then either pause app work for Gate 1, or start M4 if you decide to.

### 2026-11-14 — M2 — Memories and uploads
- Built: contributions API (create with client-chosen id = safe retry; autosave PATCH with version → 409; submit needs text or one accepted file; edits after submit call `invalidate_dependants`). Uploads: `POST /uploads` creates a `pending_upload` asset and a presigned PUT with the exact byte size signed; `upload-url` re-signs the same asset for retries; `complete` takes the browser's SHA-256 and enqueues `asset.verify`; `DELETE` marks removed; `GET …/url` gives 5-minute links after the same `can_see_asset` check RLS uses. S3 adapter `@storybook/shared/s3` (Supabase Storage locally, R2 later). Worker: `asset.verify` (exists, size, SHA-256, real type from bytes via `file-type`, photo size + EXIF date via `sharp`/`exifr`, audio duration via `ffprobe`) → `ingested` or `rejected` with a reason; `asset.preview` (WebP ≤1600 px, metadata stripped, derived asset). Web screen 3: one photo + one memory first, recorder (record, play, re-record), voice-note upload, text, optional details with "I don't remember", "Keep this out of the book", autosave to the device first (survives reload and offline), upload progress with Try again, submit; organiser reads submitted memories; book home lists memories.
- How to try it: `supabase start`, `pnpm dev`, sign in, open a book, **Add a memory**. Phone: see README "Testing on your phone".
- Tests added / passing: `pnpm test` 62/62 (new: 3 schema unit, 16 M2 integration on real storage + real worker: draft privacy via RLS, others get 404, retry-safe create, stale autosave 409, empty submit 422, edit after submit invalidates an approved edition, photo verified + preview + view-link visibility, voice recording duration, oversize refused, wrong real type, checksum mismatch, wrong-length PUT refused by storage, interrupted upload retried with no orphans, uploads private to their owner, removal, audit). `pnpm test:e2e` 4/4 incl. phone-size: one photo + one recorded memory, offline typing saved when back online, survives reload, organiser cannot see the draft, submit, organiser sees photo and voice. Lint and typecheck clean.
- New dependencies: `@aws-sdk/client-s3` + `s3-request-presigner` (architecture's storage adapter), `sharp` (previews, dimensions), `file-type` (real type from bytes), `exifr` (EXIF date), `@noble/hashes` (browser SHA-256 that also works without HTTPS). FFmpeg 9.0.2 installed via Homebrew.
- Decisions taken: none on TBDs.
- Open questions for the founder: do you want a visible edit history for memories (needs a migration)? Should HEIC be accepted?
- Next step: `/verify M2`, then M3 plan (transcription, mock transcriber, provider comparison note).

### 2026-11-14 — M1 — Accounts, projects, invitations
- Built: email sign-in with a 6-digit code (Supabase OTP; local template `supabase/templates/magic_link.html`), first-run name + 18+ attestation (`POST /v1/me/profile`). API middleware: JWT verified against Supabase JWKS (`jose`), profile load, `requireAdult`, `loadProject` (404 for non-members and malformed IDs), `requireActor`, zod bodies, `audit()` in the same transaction as every write, typed errors (400/401/403/404/409/422/429). Project state machine in `packages/shared/src/project-state.ts` with `POST /v1/projects/:pid/transition` (version-checked; system-only moves refused). Routes: create/edit project (409 on stale version), invitations (create, resend with fresh token, withdraw, claim), revoke member, people in the story. Invite tokens: 32 random bytes, only SHA-256 stored, single use, 14-day expiry, link carries the token in the URL fragment. First invite moves the book DRAFT → COLLECTING. Screens: sign-in, welcome, your books, 1 Create a book, 2 People and invitations, invite claim, book home.
- How to try it: `supabase start`, `pnpm dev`, open http://127.0.0.1:5173 and sign in with any email; read the code at http://127.0.0.1:55324 (Mailpit). Create a book, invite a second email, open the link shown in a private window (or on your phone via `http://<laptop-ip>:5173`, after setting APP_BASE_URL and VITE_API_URL to that IP), sign in as that email.
- Tests added / passing: `pnpm test` 43/43 — new: state machine (6), M1 integration against real local Supabase tokens (attestation, create + audit, validation, stale 409, transitions, non-member 404 on all 8 project routes, RLS outsider sees nothing, token hash only, contributor cannot invite/resend/withdraw, organiser cannot invite editors, duplicate invites, withdrawn/expired/old-resent/garbage/wrong-account/used tokens give identical answers, claim rate limit, revoked member loses API and RLS access at once, people CRUD + 409, every action audited, browser cannot write or read audit log), and the SQL smoke test as an automated Vitest assertion. `pnpm test:e2e` 3/3 incl. organiser creates + invites, contributor claims on a 390 px phone viewport. Lint and typecheck clean.
- Decisions taken: TBD-14 provisional default (invite email must match). Local auth rate limits raised in `supabase/config.toml` (local only). Removed the M0 `/v1/_echo` route.
- Open questions for the founder: TBD-14 confirmed as D-13 (2026-11-14). Please review the middleware in `apps/api/src/middleware/` (the M1 note asked to see it before routes; it was built in one pass this time).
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
