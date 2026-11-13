---
description: Check the current milestone against its acceptance criteria and the repo rules
argument-hint: [milestone id, e.g. M2]
disable-model-invocation: true
---

Verify milestone $ARGUMENTS honestly. Do not fix anything in this step unless I ask; report first.

1. Run `pnpm lint`, `pnpm typecheck` and `pnpm test` (and `pnpm test:e2e` if the milestone has Playwright tests). Report exact pass/fail counts.
2. Go through every acceptance criterion for $ARGUMENTS in `docs/build-plan.md`. For each one, say **met**, **partly met** or **not met**, and point to the test or file that proves it. If something is only checked manually, say so.
3. Check the non-negotiable rules in `CLAUDE.md` against the code changed in this milestone, especially:
   - every new endpoint authorises membership and role, validates with zod, and writes an audit event
   - every new table has RLS and a cross-project isolation test
   - no generated text can add facts without source claim IDs (if the milestone touches AI)
   - no secrets, presigned URLs or personal data in logs
   - stale saves return 409; jobs are idempotent
4. List anything you skipped, faked, mocked or left as TODO.
5. End with a one-line verdict: **ready to close** or **not ready**, and the shortest list of fixes needed.
