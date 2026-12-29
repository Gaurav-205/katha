# Security

What protects people's photos, voices and memories, what to do when something goes wrong, and what is still open. No system is unhackable. The aim is that one mistake or one stolen password does not expose a book, and that an attack is noticed.

## What we protect, and from whom

| Who might attack | What they want | What stops them |
| --- | --- | --- |
| A stranger on the internet | Any book, or our AI and email budget | Sign-in, bot check, rate limits, 404 for everything they are not part of |
| Someone in book A | Book B, or a friend's unfinished draft | The API checks membership on every request; Postgres row level security checks again |
| Someone who stole a contributor's inbox | That person's books | Limited to what that person can see. Codes last 10 minutes and work once |
| Someone who stole a **staff** inbox | Every book | Staff rights need an authenticator app as well, checked by the API and by Postgres |
| A hostile upload | Our worker | Type and size checks, no root, no network in the PDF browser, FFmpeg limited to local audio files, no secrets in its environment |
| A memory that gives orders to the AI | False facts in a book | Every fact must match words in its source, and a person approves it (`pnpm eval`) |
| A bug in our API | The whole database | The API's login cannot change the schema, make staff, or edit the audit trail |
| A hijacked package or CI action | Our keys | Lockfile, 3-day wait on new releases, actions pinned to commits, read-only CI token |

## The layers

- **Staff sign-in.** `/verify` sets up and checks the authenticator. `is_staff()` in SQL and `requireUser` in the API both need the session to be `aal2`. An account cannot be made staff before it has an authenticator (trigger `profiles_staff_factor`).
- **API edge** (`apps/api/src/app.ts`). 256 KB bodies (2 MB for a call transcript, staff only), 30 second timeout, security headers, `no-store` on private answers.
- **Rate limits** (`apps/api/src/lib/rate-limit.ts`). Counted in Postgres, so they hold across servers. Every change: 240 a minute per person, 600 a minute per address. Tighter: invite claims 10 a minute, uploads 60 a minute, AI and rendering 60 an hour, checkout 20 an hour, invitations 60 a day, book requests 10 a day.
- **Browser** (`apps/web/csp.ts`, `render.yaml`). The page may only run our own scripts and only talk to our own API, Supabase and storage. It cannot be framed.
- **Database logins.** `katha_api` and `katha_worker` hold only the rights they use. A new table needs its own grants in its migration, and the database tests run with these logins, so a forgotten grant fails a test. Browser roles can only read.
- **Audit trail.** Rows can be added, never changed or removed, even by the owner login. Staff opening a file of a book they are not in is recorded as `staff.file_opened`.
- **Group calls.** Meeting links must be `https` on Google Meet, Zoom or Teams. The transcript is split in memory and never stored or logged; staff cannot read the drafts it makes. Lines without a name are left out, never given to the last speaker.
- **Email.** Messages to people who have not joined contain only our own words and the link. Logs name a mailing by id, never by address.
- **AI spending.** One book may spend `AI_DAILY_CAP_MICROS` in 24 hours (default US$ 10). After that its AI jobs wait.
- **Removal.** Removed, refused and abandoned files leave storage within minutes (`asset.delete`). An organiser can delete a book; it goes after 7 days, and everyone in it sees a notice until then. Books with an order cannot be deleted.

## Making someone staff

1. They sign in, open `/verify` and set up their authenticator.
2. In the Supabase SQL editor: `update public.profiles set is_staff = true where id = '<their user id>';`

To remove: set it to `false` and delete their sessions (Supabase dashboard, Authentication, the user, sign out).

**Upgrading an existing project:** the migration takes staff rights away from every account without an authenticator, because whoever opened that inbox first could otherwise set one up. Follow the two steps above for each of them.

Lost phone: confirm who they are by voice or in person, set `is_staff = false`, delete the factor in the Supabase dashboard, and start again from step 1.

## When an alert arrives

Alerts are log lines starting `SECURITY_ALERT`, and emails to `SECURITY_ALERT_EMAIL` once real email is on (M16). Until then, set a log alert in Render on that word.

| Alert | Meaning | First step |
| --- | --- | --- |
| `staff_signed_in` | A new staff session | Ask that person. If it was not them: remove staff, sign them out, treat as an incident |
| `repeated_denials` | One account was refused 20 times in 10 minutes | Look at the paths in the log. Guessing at book addresses: block the user in Supabase |
| `ai_budget` | A book reached its daily AI cap | Normal for a very active book. Otherwise look for a loop or abuse |

## Incident steps

1. **Contain.** Sign the account out, or suspend the Render service if the problem is ours.
2. **Rotate** whatever may have leaked (table below).
3. **Find out** what was touched: `select * from audit_events where actor_id = '…' order by id;`
4. **Tell** the people affected, and the authorities where the law requires it. India's DPDP rules set short deadlines: get legal advice on the day, not after.
5. **Write down** what happened and what changed, in `docs/progress.md`.

| Key | Where | How to rotate |
| --- | --- | --- |
| Database logins | Render `DATABASE_URL` (API and worker differ) | `alter role katha_api password '…'`, update Render, redeploy |
| Supabase secret key | Tests only; no server has it | Supabase, API keys, roll |
| Storage key | Render, both services | Supabase Storage settings, new key, update, delete the old one |
| AI and transcription keys | Render worker | Provider dashboard |
| Razorpay key and webhook secret | Render API | Razorpay dashboard; change the webhook and Render together |
| Resend key | Render API | Resend dashboard, new key, update, delete the old one |
| Everyone's sessions | Supabase | Rotate the JWT signing key |

## Reviews

- 2026-12-29, M12 to M16, by Claude Code: no high or medium finding. Two low ones fixed (guessable retry key on alert emails; stray text kept around a pasted call link). This does not replace the penetration test below.

## Known limits

- An export package that was already built still contains a photo or voice that is removed later. It goes when the book is deleted.
- Staff see the transcript of a call when they paste it, and keep whatever copy the meeting tool made. The app cannot delete that copy (TBD-17).
- The AI cap counts finished jobs. A job that fails after calling the provider is not counted.
- Codes sent by email are only as safe as the inbox, for everyone who is not staff.
- Inline styles are allowed by the page policy, because the book proof needs them.

## Needs the founder

- [ ] Protect `main` on GitHub: pull request, one review, CI must pass. Turn on secret scanning with push protection, and private vulnerability reporting.
- [ ] Decide whether the repository should be private. GitHub shows it as public.
- [ ] Two-factor sign-in on GitHub, Supabase, Render, Razorpay, Anthropic and the domain registrar.
- [ ] Turnstile: site key in `VITE_TURNSTILE_SITE_KEY`, secret in Supabase, Authentication, Bot protection. Do both together, or sign-in stops working.
- [ ] Decide who records group calls, where recordings are kept and when they are deleted (TBD-17).
- [ ] Decide what happens to a person's memories in other people's books when they delete their account (TBD-16).
- [ ] An independent penetration test before real customers.
