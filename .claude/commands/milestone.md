---
description: Plan a build-plan milestone before writing any code
argument-hint: [milestone id, e.g. M2]
disable-model-invocation: true
---

We are starting milestone $ARGUMENTS. Do not write or change any code yet.

1. Read `docs/progress.md` and confirm the previous milestone is marked done. If it is not, stop and tell me what is missing.
2. Read the $ARGUMENTS section of `docs/build-plan.md`, then only the parts of `docs/product-spec.md`, `docs/architecture.md`, `docs/ai-pipeline.md` and `docs/decisions.md` that this milestone touches. Look at the current code and migrations it will change.
3. Reply with a plan in this shape:
   - **Goal** in two sentences, in plain language.
   - **Acceptance criteria**, copied from the build plan, each with how it will be tested (unit, integration, RLS, Playwright, manual).
   - **Steps**, in the order you will do them, small enough that each ends in a working, committed state.
   - **Files** you will create or change.
   - **Schema changes** (new migration file name, tables, RLS policies) or "none".
   - **New dependencies** with one line each on why, or "none".
   - **Open questions or TBDs** from `docs/decisions.md` that block anything. Ask them; do not guess.
   - **Risks** and what you will do if a step turns out bigger than expected.
4. Wait for me to approve or change the plan before you start.
