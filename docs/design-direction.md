# Katha — flow & UI design direction

Design record from three interactive prototypes built 27 Dec 2026 from the repo
docs only (no repo code was run). Sample people, dates and story
("Hostel Block C, 2019–2023") are illustrative. This is a design proposal for
review, not a spec of what exists.

**Concept in one line:** friends contribute photos, voice notes and writing; a
human editor shapes a six-chapter printed book; six cover buttons play the
original voices offline — no account, no subscription.

## Recommendation

Sequence the directions: **B collects, A proves**, in the Taste Skill pass's
two-ink system.

- Collection should feel like dropping into a shared room (Direction B):
  presence, voice-first recording, consent at the moment of recording.
- Review and approval should feel like proofing a document (Direction A):
  source-traced chapters, exact approvals, a visible freeze.
- Visual system from the Taste Skill pass: forest-and-vermilion two-ink
  risograph, plain copy, one section per screen, no captions under images,
  buttons as verb + object, no purple gradients / glass / three-equal-cards.

## The three directions

### A — Editorial paper

Indigo ink `#1D2A63`, marigold `#F09A1F`, brick `#B93A2B`, paper `#F6ECD9`.
Newsreader / Archivo / IBM Plex Mono. Eight screens, one primary action each,
13-step flow map. Feels like the book before it exists.

![Direction A](design-images/direction-a-editorial.svg)

### B — The Listening Room

Dark ink-plum, coral-and-mint, voice-first. Hub-and-spoke instead of pipeline:
open a room, invite by presence, record with live waveform and consent toggle,
resolve conflicts by listening, six voices as an album, unanimous-consent
approval.

![Direction B](design-images/direction-b-listening-room.svg)

### Taste Skill pass

Audit-first redesign applying Leonxlnx's anti-slop frontend skill as method
(not installed, no scripts run). Declared design read, live dials
(variance 7 / motion 5 / density 3), forest-and-vermilion two-ink risograph,
working 5-screen phone flow, six playable chapter buttons, runnable 10-point
pre-flight gate. Retires cream-and-brass, ink-plum purple and the
serif-display default.

![Taste Skill pass](design-images/taste-skill-pass.svg)

## Flow — 13 steps, 5 phases

| Phase | Steps | State |
|---|---|---|
| I · Start | Create project & brief → invite by private link | DRAFT → COLLECTING |
| II · Collect | Photos / voice / writing → transcribe, speaker corrects | COLLECTING |
| III · Reconcile | Extract claims & timeline → resolve conflicts together | FACT_REVIEW |
| IV · Shape | Approve six-episode outline → draft source-linked chapters → select & approve audio | OUTLINE → CHAPTER_REVIEW |
| V · Print & deliver | Layout & proof → freeze approved edition → produce & programme audio → inspect / ship / preserve | PROOF → APPROVED → DELIVERED |

States advance only via explicit actions. Production is refused, with the
reason shown, if a permission has expired, an objection is open, or a track
doesn't match the approved edition.

## Screens — one primary action each

1. **Create a book** (Organiser) — title, occasion, who it's for, finish-by,
   theme; terms up front (7 days to contribute, 2 revision rounds).
   CTA: *Create book*.
2. **People & invitations** (Organiser) — per-person status without exposing
   content, private invite links expiring in 14 days. CTA: *Send invitations*.
3. **Add a memory** (Contributor) — one photo, one memory; recorder with
   waveform/timer, transcript to correct, "I don't remember" and "Keep this
   out of the book" toggles, private autosave. CTA: *Submit memory*.
4. **Timeline & questions** (Contributor + Editor) — conflicting accounts
   side by side; keep both, approximate, or leave out. CTA: *Answer*.
5. **Review a chapter** (Contributor) — highlighted portrayal, tappable
   source chip, approve vs object; an objection blocks that material.
   CTA: *Approve my portrayal*.
6. **Review audio** (Speaker + Editor) — cleaned-up / original toggle, six
   tracks, no autoplay, approval tied to the exact file.
   CTA: *Approve my voice*.
7. **Approve the edition** (Organiser) — permissions current, no open
   objections, print + audio checksums, delivery; approving freezes.
   CTA: *Approve this edition*.
8. **Production & delivery** (Production) — unit/edition ID, 6-button QA,
   print → programme → QA → shipped, preservation package.

## Rules the UI never breaks

1. **Never invent a memory** — every factual passage is source-linked;
   uncertainty is printed as uncertainty.
2. **One primary action per screen**, plain warm words, large targets.
3. **Consent is visible on-screen**, not buried in policy. Appearing in a
   photo is not consent; expired/withdrawn links reveal nothing; removal
   can't recall downloads, and the UI says so.
4. **No autoplay, ever** — in the app or the book.
5. **Drafts are private and autosaved** until submitted; uploads resumable;
   errors explain the next step.
6. **Approvals are exact** — audio approval bound to the file's checksum;
   only the frozen approved edition enters production; later edits create a
   visible new candidate and invalidate approval; payment alone never
   releases a book.

## Open questions

- Illustrating real people needs its own consent decision; pilot uses the
  group's real photos.
- One pilot theme — enough, or does the occasion need a second?
- Image-quality bar shown at proof: what bar, and who accepts?
- What Direction B must validate before shipping: presence model, consent
  toggle comprehension, conflict-by-listening with non-technical contributors.
