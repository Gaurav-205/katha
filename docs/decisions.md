# Decisions

Settled decisions and open questions. Claude Code must not change a settled decision or resolve a TBD on its own; it asks the founder and records the answer here with a date.

Source documents: the 24 September 2026 research and launch dossier (parts 1–5), the November 2026 research update, and the founder roadmap.

## Settled

| ID | Decision | Date | Notes |
| --- | --- | --- | --- |
| D-01 | Product is a physical printed book made from a group's real photos, voices and memories. | 2026-09 | Digital preview exists only for review and approval, not sale. |
| D-02 | First customers are college friend groups and graduation groups. | 2026-09 | Couples, family milestones and corporate come later. |
| D-03 | Pilot format: about 5 principal contributors, 6 shared episodes, about 40 interior pages. | 2026-09 | Store as project config, not constants scattered in code. |
| D-04 | Six chapters map to six audio tracks; one numbered button per chapter. | 2026-09 | Audio target 15–20 min finished; costing ceiling 30 min. |
| D-05 | Original voices by default. Two audio treatments: "Hear the memory" (edited original excerpts) and "Hear the chapter" (a contributor reads the approved text). | 2026-09 | No voice cloning. No synthetic narration of real people's voices. |
| D-06 | No invented facts, dialogue, feelings or private thoughts. Every factual passage is source-linked; humans review every chapter. | 2026-09 | See `ai-pipeline.md`. |
| D-07 | Small app + one background worker + Postgres job table. No microservices, no cross-customer retrieval/vector DB. | 2026-09 | |
| D-08 | Stack: React/Vite/TS web, Hono API (Cloudflare Workers-compatible), Supabase Auth + Postgres, S3-compatible private storage, Node worker with FFmpeg. | 2026-11 | Dossier recommended the same layers. Storage is behind an adapter so Supabase Storage (local/pilot) and Cloudflare R2 (later) both work. |
| D-09 | All writes go through the API; the browser reads through Supabase with RLS. | 2026-11 | One place for authorisation and audit. |
| D-10 | Contributors must be 18+ during the pilot (self-attested at sign-up). | 2026-11 | India DPDP verifiable parental consent rules apply from May 2027; minors need a separate decision. |
| D-11 | Payment success never releases production. Only an `approved` edition can be produced. | 2026-09 | |
| D-12 | The physical device is offline: no microphone, no wireless, no app needed to listen. | 2026-09 | The app produces the track files and button map; programming the module is a staff step. |
| D-13 | An invitation can only be claimed by an account signed in with the email it was sent to. | 2026-11-14 | Was TBD-14. A forwarded link does not let someone else in; the organiser re-invites if a person uses another address. |
| D-14 | First market is India; payments through Razorpay hosted Payment Links, priced in INR. | 2026-12-03 | Was TBD-01 + TBD-11. `PAYMENT_PROVIDER=razorpay`; the signed webhook (`/v1/webhooks/payments/razorpay`) is the only thing that marks an order paid. Refunds are done by staff in the Razorpay dashboard for now. Real price, GST and shipping still to set. |
| D-15 | Version 1 plays voices from built-in buttons only; no QR codes. | 2026-12-03 | Was TBD-02. Export stays tracks + `button-map.json`; no public or hosted audio links. |
| D-16 | Chapters are written in the third person ("they met in August 2019"). | 2026-12-03 | Was TBD-15. Keeps clear who remembers what; `classic@1` theme `voice.viewpoint`. |
| D-17 | Text generation uses Claude (`claude-opus-5-5` by default) through the official SDK, with server-side refusal fallback. | 2026-12-03 | Was TBD-07. `AI_TEXT_PROVIDER=anthropic`, optional `AI_TEXT_MODEL`, key in `ANTHROPIC_API_KEY`. Cost recorded per job at $4/$20 per million tokens. |

## Open — Claude Code must ask, not guess

| ID | Question | Default until decided | Blocks |
| --- | --- | --- | --- |
| TBD-03 | Launch language. | English for UI and output. Store input/output/transcription language per project anyway. | Prompt tuning, transcription provider choice |
| TBD-04 | Theme catalogue. | One default theme, `classic@1`, as a versioned config. Do not add speculative themes. | M8 |
| TBD-05 | Brand/product name. | "Katha" since 2026-12-29 (P-08), as `APP_NAME` plus the emails and page titles. Package names stay `@storybook/*`. | Marketing pages |
| TBD-06 | Transcription provider. | Sarvam (`saaras:v4`) and Deepgram (`nova-3`, `mip_opt_out=true`) adapters are both built; `mock` in dev/tests. Founder picks one after `pnpm score:transcription` on 10–15 consented samples and written data terms. | Real voice notes in production |
| TBD-08 | PDF renderer. | Playwright/Chromium printing HTML+CSS with explicit trim, bleed and safe area. Treat output as intermediate until it passes the chosen printer's preflight. | M8, printer choice |
| TBD-09 | Trim size, page count multiple, bleed, cover/spine spec. | 8 × 8 in, 3 mm bleed, page count multiple of 4, placeholder spine width from config. | M8 final values |
| TBD-10 | Audio module and its file/button mapping rules. | `button-map.json` maps button 1–6 to track filenames 01.mp3–06.mp3; assembly tool is a later step. | M10 assembly tool |
| TBD-12 | Email provider. | Adapter with `console` provider in dev; Supabase Auth emails for login. | M1 invites in production |
| TBD-13 | Loudness target for tracks. | −16 LUFS integrated, −1.5 dBTP true peak, mono 44.1 kHz MP3 at 128 kbit/s; confirm by listening on the real speaker. | M7 final values |
| TBD-17 | Call recordings: which tool records, where the file and its transcript are kept, and when they are deleted. | The app stores neither. Staff must delete their own copy by hand. | Real group calls |
| TBD-16 | What happens to someone's memories in other people's books when they delete their account. | Not built. Book deletion (organiser, 7 days' notice) exists; account deletion requests are handled by hand. | Self-service account deletion |

## Proposed — built this way, founder to confirm

| ID | Proposal | Date | Notes |
| --- | --- | --- | --- |
| P-01 | Staff accounts must use an authenticator app. | 2026-12-29 | M12. Without it a staff account has no more rights than anyone else. |
| P-02 | A book is deleted 7 days after the organiser asks; not possible once it has an order. | 2026-12-29 | M12. `BOOK_DELETE_GRACE_DAYS`. |
| P-03 | One book may spend at most US$ 10 on AI in 24 hours. | 2026-12-29 | M12. `AI_DAILY_CAP_MICROS`. |
| P-04 | After a group call, each speaker checks and submits their own words. Staff confirm that everyone agreed to be recorded; the transcript is not kept. | 2026-12-29 | M15. Someone who does not want to be recorded adds memories in the app instead. Who makes the recording, where it is kept and when it is deleted still needs a decision (TBD-17). |
| P-05 | The request form records interest in other book styles; books still print in Classic. | 2026-12-29 | M14. Keeps TBD-04 open. |
| P-06 | Resend sends our emails. | 2026-12-29 | M16. Would settle TBD-12. |
| P-07 | The public pages promise: a call is included, you pay only when you order, we answer a request with a time. | 2026-12-29 | M14. Change the words in `Landing.tsx` and `Request.tsx` if any of this is wrong. |
| P-08 | The product is called Katha, written with कथा beside it. | 2026-12-29 | Would settle TBD-05. Check the trademark and the domain before printing it on anything. |
| P-09 | The app is printed in two inks: green for what you read, red only for what you press. One typeface, Anek Latin; words that end up in the book are in the book's own typeface. | 2026-12-29 | From the design direction in Gaurav-205/katha pull request 1. The printed book (`CLASSIC_V1`) is unchanged and still brown. |

## Change log

Add a dated line here whenever a TBD is resolved or a decision changes.

- 2026-12-29 — P-08 (name) and P-09 (look) added.
- 2026-12-29 — P-07 and TBD-17 added while building M14 and M15.
- 2026-12-29 — Proposals P-01 to P-06 and TBD-16 added while building M12. None is settled until the founder says so.

- 2026-12-03 — Founder decided: India + Razorpay (D-14), buttons only (D-15), third person (D-16), Claude for text (D-17). TBD-06 narrowed to Sarvam vs Deepgram, both built, choice after the sample test.

- 2026-11-15 — Prompt review done: prompts moved to v2 (see ai-pipeline.md "Prompt review rules"). Chapter length is now a ceiling (`maxWords` 400 is a placeholder until the layout sets it); TBD-15 added for narrative voice with third person as the provisional default.
- 2026-11-14 — Founder chose to build M4 onward before Gate 1 (build-plan timing table overridden; roadmap gates for the business still apply).
- 2026-11-14 — TBD-14 resolved by the founder as D-13: invite email must match the signed-in email.
- 2026-11-14 — TBD-14 added with a provisional default (invite email must match the signed-in email).
- 2026-11-13 — File created from the dossier, the November update and the founder roadmap.
