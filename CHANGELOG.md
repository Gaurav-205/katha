# Changelog

What changed for people using or running Katha, newest first. How it was built and tested is in `docs/progress.md`. There are no numbered releases yet, so entries go under the milestone they belong to.

## Unreleased

### Before you upgrade

- **Run the four new migrations** (`supabase db push`, or `supabase db reset` locally): `20261229000000` to `20261229030000`.
- **Staff lose staff rights until they set up an authenticator app.** Follow "Making someone staff" in `docs/security.md`.
- **The API and worker use their own database logins**, `katha_api` and `katha_worker`. Set a password for each before deploying (`docs/staging.md`).
- **New settings** are listed and explained in `.env.example`. Locally, `pnpm env:local --force` writes a fresh `.env`. It replaces the whole file, so copy any keys you added by hand first.
- Emails are only logged until `EMAIL_PROVIDER=resend` is set with a key and a verified sender.

### Added

- **Public pages (M14).** A landing page, and a fictional sample book at `/sample` that anyone can read without an account.
- **Book requests (M14).** One form at `/request` makes the book, the invitations and a request for a group call. Staff set the time at `/production/calls`.
- **Group calls (M15).** Staff paste the call's transcript. Each member gets only their own words, as private drafts to fix and submit. The transcript is not kept.
- **Emails (M16).** Invitation, request received, call arranged or cancelled, and words ready to check, through Resend.
- **Staff sign-in with an authenticator code (M12)**, checked by the API and by the database.
- **Book deletion (M12).** The organiser can delete a book; it goes after 7 days, and everyone in it sees a notice until then.
- **Protection (M12).** Rate limits on every change, a page security policy, security alerts, an audit trail that cannot be edited, a daily AI spending limit per book, and limits on the tools that open uploads.
- **CI checks (M12, M13).** CodeQL, Dependabot, a dependency audit, a colour contrast test, and a check that the built theme is up to date.

### Changed

- **The product is called Katha**, written with कथा beside it. Package names stay `@storybook/*`.
- **New look (M13).** Green for what you read, red for what you press, one typeface. New sign-in, welcome and invitation screens. The printed book looks the same as before.
- The book page shows memories first, then the steps to make the book.
- Error messages say what failed and what to do next.
- **Smaller pages.** The first visit to the landing page downloads 288 KB instead of 551 KB. Visitors no longer download the sign-in library.
- Sign-in codes last 10 minutes instead of an hour.

### Fixed

- An email failure no longer loses the one-time invite link.
- Removed, refused and abandoned files now leave storage. Before, they stayed.
- Jobs added together run in the order they were added.
- Unknown AI models are no longer counted as free.

### Security

- Browser roles held write rights on every table, with row security as the only wall. They can now only read.
- Whoever opened a staff inbox first could have set up its authenticator. An account now needs one before it can become staff.
- The API no longer receives the Supabase secret key, which it never used.

## M0 to M11 — 2026-11-14 to 2026-12-03

Accounts and invitations, memories and uploads, transcripts, facts and timeline, outline, chapters, audio tracks, layout and proofs, edition export, orders and production, hardening, and the first real provider adapters. See `docs/progress.md`.
