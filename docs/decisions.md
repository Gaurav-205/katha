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

## Open — Claude Code must ask, not guess

| ID | Question | Default until decided | Blocks |
| --- | --- | --- | --- |
| TBD-01 | First market: India or United States? | Build market-agnostic: currency, tax and shipping are config. No market-specific code before M10. | M10 payments, shipping |
| TBD-02 | Audio in version 1: built-in buttons, QR codes, or both? | Export always produces tracks + `button-map.json`. QR delivery needs a hosting and privacy decision first. | M9 export variants |
| TBD-03 | Launch language. | English for UI and output. Store input/output/transcription language per project anyway. | Prompt tuning, transcription provider choice |
| TBD-04 | Theme catalogue. | One default theme, `classic@1`, as a versioned config. Do not add speculative themes. | M8 |
| TBD-05 | Brand/product name. | Use "StoryBook" as a working name in code and UI copy behind one constant. | Marketing pages |
| TBD-06 | Transcription provider. | `mock` provider in dev/tests; real provider chosen after testing names, accents, noise and mixed-language speech on a consented sample. | M3 production use |
| TBD-07 | Text generation model. | Anthropic Claude via the official SDK; model ID from env (`AI_TEXT_MODEL`). Record provider + model + cost on every job. | — |
| TBD-08 | PDF renderer. | Playwright/Chromium printing HTML+CSS with explicit trim, bleed and safe area. Treat output as intermediate until it passes the chosen printer's preflight. | M8, printer choice |
| TBD-09 | Trim size, page count multiple, bleed, cover/spine spec. | 8 × 8 in, 3 mm bleed, page count multiple of 4, placeholder spine width from config. | M8 final values |
| TBD-10 | Audio module and its file/button mapping rules. | `button-map.json` maps button 1–6 to track filenames 01.mp3–06.mp3; assembly tool is a later step. | M10 assembly tool |
| TBD-11 | Payment provider. | Adapter with `mock`; Razorpay (India) or Stripe (US) once TBD-01 is decided. | M10 |
| TBD-12 | Email provider. | Adapter with `console` provider in dev; Supabase Auth emails for login. | M1 invites in production |
| TBD-15 | Narrative voice of chapters: third person ("they met in August 2019") or first person plural ("we met…")? | Third person, from the `classic@1` theme config (`voice.viewpoint`). First person plural reads more like the group's own book but blurs who remembers what. | M6 drafting prompt tuning |
| TBD-13 | Loudness target for tracks. | −16 LUFS integrated, −1.5 dBTP true peak, mono 44.1 kHz MP3 at 128 kbit/s; confirm by listening on the real speaker. | M7 final values |

## Change log

Add a dated line here whenever a TBD is resolved or a decision changes.

- 2026-11-15 — Prompt review done: prompts moved to v2 (see ai-pipeline.md "Prompt review rules"). Chapter length is now a ceiling (`maxWords` 400 is a placeholder until the layout sets it); TBD-15 added for narrative voice with third person as the provisional default.
- 2026-11-14 — Founder chose to build M4 onward before Gate 1 (build-plan timing table overridden; roadmap gates for the business still apply).
- 2026-11-14 — TBD-14 resolved by the founder as D-13: invite email must match the signed-in email.
- 2026-11-14 — TBD-14 added with a provisional default (invite email must match the signed-in email).
- 2026-11-13 — File created from the dossier, the November update and the founder roadmap.
