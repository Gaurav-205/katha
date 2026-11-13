import type { MemberRole, ProjectStatus } from './enums';

/** Who acts: a member role, StoryBook staff, or the system (another endpoint, e.g. edition approval). */
export type Actor = MemberRole | 'staff';
type Trigger = Actor | 'system';

interface Transition {
  from: ProjectStatus;
  to: ProjectStatus;
  by: readonly Trigger[];
}

const PRE_PRODUCTION: ProjectStatus[] = [
  'DRAFT',
  'COLLECTING',
  'FACT_REVIEW',
  'OUTLINE_APPROVED',
  'CHAPTER_REVIEW',
  'PROOF_REVIEW',
];

/**
 * Allowed project status moves (docs/product-spec.md workflow). Forward only, plus cancel before production.
 * 'system' moves happen inside other endpoints (outline approval M5, edition approval M9, production M10)
 * and cannot be requested through POST /transition.
 */
export const PROJECT_TRANSITIONS: readonly Transition[] = [
  { from: 'DRAFT', to: 'COLLECTING', by: ['organiser', 'staff'] },
  { from: 'COLLECTING', to: 'FACT_REVIEW', by: ['organiser', 'editor', 'staff'] },
  { from: 'FACT_REVIEW', to: 'OUTLINE_APPROVED', by: ['system'] },
  { from: 'OUTLINE_APPROVED', to: 'CHAPTER_REVIEW', by: ['editor', 'staff'] },
  { from: 'CHAPTER_REVIEW', to: 'PROOF_REVIEW', by: ['editor', 'staff'] },
  { from: 'PROOF_REVIEW', to: 'APPROVED_EDITION', by: ['system'] },
  { from: 'APPROVED_EDITION', to: 'IN_PRODUCTION', by: ['system'] },
  { from: 'IN_PRODUCTION', to: 'QA_PASSED', by: ['system'] },
  { from: 'QA_PASSED', to: 'SHIPPED', by: ['staff'] },
  { from: 'SHIPPED', to: 'DELIVERED', by: ['staff'] },
  ...PRE_PRODUCTION.map((from) => ({
    from,
    to: 'CANCELLED' as const,
    by: ['organiser', 'staff'] as const,
  })),
];

export type TransitionCheck =
  { ok: true } | { ok: false; reason: 'illegal_transition' | 'not_allowed' | 'system_only' };

/** Can `actors` (all roles the caller holds) move a project from `from` to `to` by request? */
export function checkTransition(
  from: ProjectStatus,
  to: ProjectStatus,
  actors: readonly Actor[],
): TransitionCheck {
  const t = PROJECT_TRANSITIONS.find((x) => x.from === from && x.to === to);
  if (!t) return { ok: false, reason: 'illegal_transition' };
  if (t.by.length === 1 && t.by[0] === 'system') return { ok: false, reason: 'system_only' };
  return actors.some((a) => t.by.includes(a)) ? { ok: true } : { ok: false, reason: 'not_allowed' };
}

/** Status moves this caller may request from `from`, for showing buttons. */
export function availableTransitions(
  from: ProjectStatus,
  actors: readonly Actor[],
): ProjectStatus[] {
  return PROJECT_TRANSITIONS.filter(
    (t) => t.from === from && checkTransition(from, t.to, actors).ok,
  ).map((t) => t.to);
}
