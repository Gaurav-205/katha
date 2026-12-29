# Product spec

## One-line definition

A group invites its members, each adds photos, voice notes and written memories about a shared history, and the system helps a human editor turn those into one approved six-chapter book: printed pages plus six offline audio tracks, one per chapter button.

## Who uses it

| Role | Who | Can do |
| --- | --- | --- |
| Organiser | The person who starts and usually pays for the book | Create project, invite and remove contributors, see submitted memories, approve outline and final edition, enter delivery details |
| Contributor | A group member invited by link | Add, edit and submit their own memories; correct their own transcripts; answer questions; review chapters they appear in; approve or object to their own portrayal, photos and voice |
| Editor (staff) | Katha team | Everything in projects assigned to them: run extraction, resolve claims, draft and edit chapters, select audio, prepare proofs |
| Production (staff) | Katha team | Production queue, export packages, record print and audio assembly, unit QA, shipment |

A **person in the story** is not the same as an **app user**. Someone can appear in a photo without having an account; a contributor can tell a story about several people. Consent is never inferred from either record existing.

## The workflow (13 steps)

| Step | What happens | Output | Project status after |
| --- | --- | --- | --- |
| 1 Create project | Organiser picks occasion, intended reader, people, approximate period, privacy, theme, finish date; sees contribution deadline and revision allowance; agrees to terms | Project brief, schedule | `DRAFT` |
| 2 Invite | Individual invite links with expiry; resend; withdraw. Claiming requires sign-in before any private material is shown. Screen explains what the contributor can see, supply, and who receives the book | Memberships and permissions | `COLLECTING` |
| 3 Collect | Start with one photo and one memory, then more. For each: who appears, approximate date, place, what happened before and after, what to preserve. Record, type or upload. Drafts save automatically. "I don't remember" and "Keep this out of the book" are valid answers | Source photos, recordings, text, publication preferences | `COLLECTING` |
| 4 Transcribe | Timestamped segments, original language, speaker labels, uncertain words marked. Speaker corrects names and places first | Corrected transcripts linked to recording + time range | — |
| 5 Extract | Suggested people, relationships, events, dates, quotes, feelings, linked images become claims labelled contributor-reported / corroborated / disputed / unresolved. File-metadata dates are suggestions only | Claim ledger and timeline | `FACT_REVIEW` |
| 6 Resolve | Short questions tied to specific conflicts. Keep both accounts until resolved; the group may approve an approximate date, both perspectives, or omission. Never average or pick the louder voice | Approved accounts, explicit uncertainties, exclusions | `FACT_REVIEW` |
| 7 Outline | Six episodes in an order that introduces the people and how they became a group. Each: summary, people, sources, image candidates, audio candidates. No invented causal links | Approved outline | `OUTLINE_APPROVED` |
| 8 Chapters | One chapter at a time from its approved sources, every factual passage source-linked. Editor reviews; contributors review their portrayal and attributed statements | Versioned chapters; unresolved sensitive objections block that material | `CHAPTER_REVIEW` |
| 9 Audio | Select excerpts or have a speaker record the approved text. Cautious cleanup; untouched original kept. Record speaker, source range, edits, permission, chapter | Six approved tracks + chapter-to-track map | `CHAPTER_REVIEW` |
| 10 Layout | Apply theme, photos, captions, text, numbered audio cues. Screen proof + production proof. Low-resolution images force a choice: smaller, better upload, approved treatment, or exclude | Preview, interior PDF, cover PDF, accepted limitations | `PROOF_REVIEW` |
| 11 Freeze | Organiser approves the complete edition only after required permissions and reviews are complete. Snapshot everything. Any later relevant edit invalidates approval and creates a new candidate | Immutable production bundle | `APPROVED_EDITION` |
| 12 Produce | Printer gets only approved files. Each audio module is programmed from the same edition bundle; the assembly screen shows project, order, edition and unit IDs first | Assembled book + per-unit log | `IN_PRODUCTION` |
| 13 Inspect and deliver | Check page order, crop, colour, binding, button labels, every track, volume, power. Compare each button with its printed chapter. Deliver digital preservation package and repair instructions | Shipment, unit QA, customer export | `QA_PASSED` → `SHIPPED` → `DELIVERED` |

Project states move forward only through explicit actions; the API rejects illegal transitions. Jobs have their own states and never pretend a missing contribution is "still generating".

Blocking conditions — production is refused, with a reason shown, if any of these hold: an expired or withdrawn permission covering included material; an unresolved sensitive objection; an invalid print file; an audio track whose checksum does not match the edition manifest; an edition that is not `approved`.

## Two ways to start

1. **Do it yourself.** Create a book, invite people, collect memories (the steps above).
2. **Ask for a call.** `/request` makes the book and the invitations and asks for a group call. Staff set a time (`/production/calls`). After the call each person gets their own words as private drafts. They fix them, remove what they do not want and submit. Then the steps above continue from Extract. Voice notes for the six buttons are still recorded one by one.

Visitors can read a fictional sample book at `/sample` without an account.

## The eight screens

Each screen has one primary action. Drafts autosave. Uploads resume after interruption. Errors are recoverable and say what to do next.

### 1. Create a book (organiser)
Fields: title, occasion, intended reader, group name, approximate period, finish date, theme preview (one theme in pilot), contribution deadline (default 7 days), revision rounds (default 2). Terms checkbox. Primary action: **Create book**.
Accept: creates project in `DRAFT`, organiser membership, audit event; validation errors inline.

### 2. People and invitations (organiser)
List of contributors with status (invited / joined / submitted / reminders sent), people-in-the-story list, deadline. Invite by email; copy link; resend; withdraw. Primary action: **Invite**.
Accept: each invite has its own token, stored hashed, with expiry (default 14 days); withdrawn and expired links show a clear message and reveal nothing; resend count tracked.

### 3. Add a memory (contributor)
Start: one photo + one memory. Inputs: photos (multi-select, progress, resume), voice recording in the browser (with re-record and playback), text. Context prompts: who appears, approximate date, place, what happened just before, what you misunderstood at the time, which detail friends would recognise. Toggles: "I don't remember" per prompt; "Keep this out of the book". Visibility: private draft until **Submit**.
Accept: draft survives reload and network loss; submit makes it visible to the organiser and editors only; author can edit after submit, creating a new revision.

### 4. Timeline and questions (contributor + editor)
Timeline of claims grouped by event with date precision shown ("around March 2024"), status badges, sources. Open questions assigned to the current user first. Primary action: **Answer** (contributor) / **Resolve** (editor).
Accept: disputed claims show both accounts side by side; resolving records who decided and how (approximate date, both perspectives, omit).

### 5. Review a chapter (editor, then contributors)
Chapter text with each passage's sources one tap away; photos for the chapter; comments; version history. Contributor view highlights passages about them and attributed quotes, with **Approve** or **Object** (with reason; sensitive flag).
Accept: stale save returns a reconcile prompt; an open sensitive objection blocks the edition.

### 6. Review audio (editor, then speaker)
Per chapter: candidate clips (speaker, source recording, start/end), playback (explicit, never autoplay), trim, cleanup preview vs original, assignment to chapter. Speaker approves their own voice.
Accept: processed track kept separately from original; duration and loudness shown; approval tied to the processed file's checksum.

### 7. Approve the edition (organiser)
Full page-by-page preview, six tracks with playback, list of unresolved issues (must be empty), accepted image limitations, delivery details. Primary action: **Approve this edition**.
Accept: button disabled with reasons while anything blocks; approval snapshots edition; later changes invalidate it visibly.

### 8. Production and delivery (staff only)
Queue of approved editions and orders; export package; print status; per-unit audio provisioning (shows project, order, edition, unit serial before copying); per-unit QA checklist; shipment tracking; customer export.
Accept: a unit cannot be marked QA-passed unless every button's track checksum matches the manifest and every checklist item is recorded.

## Business rules

- Contributor drafts are private to their author until submitted. Other contributors never see each other's unfinished accounts.
- Removing a member revokes access immediately; it cannot recall files already downloaded — say so in the UI.
- Withdrawing consent for material removes it from future editions and invalidates current approvals that include it.
- Paid generation actions spend project credits reserved atomically when the job is enqueued; double clicks cannot exceed the allowance.
- Words from a group call belong to the person who said them. Staff cannot submit for someone, and cannot read a draft before it is submitted.
- Nothing from a call is imported unless staff confirm that everyone on it agreed to be recorded.
- Every staff action on a project is audited.
- Delivered books play offline; nothing about listening depends on an account or subscription.

## Out of scope for the pilot

Large groups beyond about 15, real-time co-editing, automatic page detection, voice cloning, unrestricted image generation, a marketplace, minors as contributors, multiple themes, multiple languages in one book, native mobile apps.

Illustration of real people is deferred: the pilot uses real photos. Any later illustration feature needs its own decision on likeness, consent and quality review.

## Pilot success criteria (from the dossier)

- Five group projects complete the full workflow.
- At least 70% of invited contributors submit a usable memory within seven days; reminders counted.
- At least four of five groups rate "this feels like us" 4/5 or higher.
- A reader outside each group can explain the main relationships and sequence.
- No known fabricated event, quote or private thought in any shipped edition.
- Every button plays its correct track on every shipped unit, offline.
