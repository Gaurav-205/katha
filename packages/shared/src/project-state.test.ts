import { describe, expect, it } from 'vitest';
import { PROJECT_STATUSES } from './enums';
import { availableTransitions, checkTransition, PROJECT_TRANSITIONS } from './project-state';

describe('project state machine', () => {
  it('organiser opens collection; contributor cannot', () => {
    expect(checkTransition('DRAFT', 'COLLECTING', ['organiser'])).toEqual({ ok: true });
    expect(checkTransition('DRAFT', 'COLLECTING', ['contributor'])).toEqual({
      ok: false,
      reason: 'not_allowed',
    });
  });

  it('rejects skipping steps and moving backwards', () => {
    expect(checkTransition('DRAFT', 'FACT_REVIEW', ['staff']).ok).toBe(false);
    expect(checkTransition('FACT_REVIEW', 'COLLECTING', ['staff'])).toEqual({
      ok: false,
      reason: 'illegal_transition',
    });
  });

  it('system-only moves cannot be requested, even by staff', () => {
    expect(checkTransition('PROOF_REVIEW', 'APPROVED_EDITION', ['staff', 'organiser'])).toEqual({
      ok: false,
      reason: 'system_only',
    });
  });

  it('cannot cancel once in production', () => {
    expect(checkTransition('IN_PRODUCTION', 'CANCELLED', ['staff']).ok).toBe(false);
    expect(checkTransition('COLLECTING', 'CANCELLED', ['organiser']).ok).toBe(true);
  });

  it('every status except terminal ones has a way forward', () => {
    const terminal = ['DELIVERED', 'CANCELLED'];
    for (const s of PROJECT_STATUSES.filter((x) => !terminal.includes(x))) {
      expect(PROJECT_TRANSITIONS.some((t) => t.from === s && t.to !== 'CANCELLED')).toBe(true);
    }
  });

  it('lists buttons for the caller', () => {
    expect(availableTransitions('DRAFT', ['organiser'])).toEqual(['COLLECTING', 'CANCELLED']);
    expect(availableTransitions('DRAFT', ['contributor'])).toEqual([]);
  });
});
