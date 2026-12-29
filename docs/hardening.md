# M11 hardening report

Each item from the M11 checklist in `docs/build-plan.md`, with what was checked, how, and the result. Local results come from one MacBook (Apple silicon) running local Supabase in Docker; anything that needs a hosted environment is marked **not done** with the steps to do it.

## Load

**Done (local).** `pnpm load` (`apps/api/scripts/load.mjs`) against a running API creates its own book and 21 users.

| Run (2026-11-15, local loopback) | Requests | p50 | p95 | Max | Errors |
| --- | --- | --- | --- | --- | --- |
| 20 contributors at once: create, 5 autosaves, submit | 140 | 12 ms | 30 ms | 33 ms | 0 |
| Burst of 100 photo uploads (5 per person at once): API calls | 220 | 31 ms | 164 ms | 188 ms | 0 |
| Same burst: storage PUTs, 200 KB each (19.5 MB total) | 100 | 1077 ms | 1158 ms | 1977 ms | 0 |

The whole upload burst took 2.0 s. Network profile: loopback on one machine, so no real latency or bandwidth limits. **Still to do:** run the same script from the intended user region against staging, on a throttled 4G profile, with real photo sizes (3–8 MB phone photos).

## p95 under 750 ms for ordinary API operations

**Met locally** (30 ms and 164 ms above). **Not yet measured from the user region**, which needs staging.

## Failure drills

**Done.** `apps/api/src/drills.db.test.ts`, plus earlier tests:

| Drill | Result | Test |
| --- | --- | --- |
| Transcription provider timeout | Job goes back to the queue, succeeds later; one transcript; memory and recording intact | drills |
| Worker restart mid-job | Another worker finishes after the lease expires; exactly one result | `worker.db.test.ts`, `m3.db.test.ts` |
| Duplicate submission (double tap) | One submit succeeds, the other gets 409; submitted once, nothing lost | drills |
| Stale edit | 409, no overwrite (memories, chapters, outline, claims, people, projects) | m1, m2, m5, m6 |
| Expired invitation | Same "not valid" answer as any bad link; reveals nothing | m1 |
| Storage quota or outage during a job | Job retries; the accepted original stays `ingested` | drills |
| Upload refused by storage mid-way | Memory text stays; the same asset can be retried with a fresh link | drills, m2 |

No accepted contribution was lost in any drill.

## Restore

**Database part done locally (2026-12-29).** `pg_dump` of the local database restored into a second database in about a second: same counts of projects, memories, claims, audit rows and users, all 29 read policies and 12 triggers present, row security on everywhere, and `katha_api` still unable to edit audit rows. Files were not part of it.

**Hosted drill not done.** It needs a second hosted Supabase project. Steps when staging exists:

1. Create a new Supabase project (for example `storybook-restore-test`) in the same region. Note its URL and keys.
2. Run `supabase db dump --db-url <production db url> -f backup.sql` (or use the daily backup / PITR download from the dashboard).
3. Apply it: `psql <restore db url> -f backup.sql`.
4. Copy the storage bucket. For R2 or S3: `aws s3 sync s3://storybook-private s3://storybook-private-restore --endpoint-url ...`.
5. Point a local `.env` at the restore project (URL, keys, `DATABASE_URL`, storage) and run `pnpm dev`. Sign in, open a book, play a recording, open the proof and download an export package. Run `node scripts/verify-package.mjs` on it.
6. Record the time each step took and anything missing, here.

## Cost report

**Done (tooling).** `pnpm cost:report [YYYY-MM]` sums `jobs.cost_micros` by operation/provider/model and by book for a month. All costs are $0 today because every AI provider is a mock. **Still to do:** after real providers (TBD-06, TBD-07), run it monthly and paste the provider bills beside it. Infrastructure costs (Supabase plan, storage, hosting) are not recorded by jobs and must be added by hand. The dossier's cost assumptions are not in this repo, so no comparison was made.

## Accessibility pass

**Done for 10 screens**, automatically. `e2e/tests/a11y.spec.ts` runs at 390 px and checks each screen for:

- every input, select and textarea has a label;
- every button and link has a name and is at least 44 px tall (unless inline in text);
- images have alt text and there is exactly one h1;
- nothing scrolls sideways.

Screens covered: landing, sign in, create a book, people and invitations, book home, add a memory, timeline, outline, edition, order. Sign-in also works keyboard-only. All pass.

- **Not covered automatically:** chapter review, proof and production. These need seeded approved content or a staff sign-in. They are covered by the flow tests but not by this checklist.
- **Colour contrast** is measured since M13: `e2e/tests/contrast.spec.ts` checks all text on the public and member pages, light and dark.
- **Not checked:** text scaling to 200%.
- **Next step:** a manual screen-reader pass, VoiceOver on iPhone and TalkBack on Android, on the contributor screens.

## Security review

**Done.**

- RLS across all tables: `apps/api/src/security.db.test.ts` checks every table in `public`:
  - RLS is enabled everywhere, and there are no insert/update/delete policies.
  - A signed-in outsider sees nothing except their own profile, in a database full of other books.
  - Anonymous visitors see nothing.
  - The queue and invalidation functions cannot be called from the browser.
- Cross-project isolation per route: 404 for non-members in every milestone's tests.
- No secrets in the client bundle: `pnpm check:bundle` builds the web app and checks that no server-only secret value and no server module is in it. Passes.
- Presigned URLs, tokens and invite links absent from logs: the API logs method, path, status and time only. A test runs an invite and an upload flow, then checks every log line. The console mailer logs only the recipient and subject.
- Rate limits:
  - invite claim: 10 per minute per person;
  - upload requests: 60 per minute per person (M11).

  Since M12 these are counted in Postgres and cover every change (`docs/security.md`).
- Still open:
  - a third-party penetration test before scale.
