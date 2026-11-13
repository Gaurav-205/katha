import { describe, expect, it } from 'vitest';
import { checkOutline, type OutlineEpisode } from './outline';

const ep = (claimIds: string[], photo = true): OutlineEpisode => ({
  title: 't',
  summary: '',
  claimIds,
  peopleIds: [],
  photoAssetIds: photo ? ['p'] : [],
  audioSegmentIds: [],
});
const known = {
  episodeCount: 2,
  approvedClaimIds: new Set(['a', 'b']),
  allClaimIds: new Set(['a', 'b', 'x']),
  peopleIds: new Set<string>(),
  photoIds: new Set(['p']),
  segmentIds: new Set<string>(),
};

describe('checkOutline', () => {
  it('passes a valid outline and reports gaps without failing', () => {
    expect(checkOutline([ep(['a']), ep(['b'], false)], known)).toEqual({
      problems: [],
      gaps: ['Chapter 2 has no photo yet.'],
    });
  });
  it('rejects unknown, unapproved and reused claims, and the wrong chapter count', () => {
    const r = checkOutline([ep(['a', 'zzz']), ep(['a', 'x']), ep([])], known);
    expect(r.problems).toEqual([
      'The book needs exactly 2 chapters (this has 3).',
      'Chapter 1 uses a fact that does not exist (zzz).',
      'A fact is used in chapter 1 and chapter 2.',
      'Chapter 2 uses a fact that is not approved yet (x).',
    ]);
  });
});
