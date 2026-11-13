import { describe, expect, it } from 'vitest';
import { MockTranscriber } from './providers/transcriber';
import { markUncertain, stripUncertain, uncertainParts } from './transcript';

describe('uncertain word markers', () => {
  it('marks whole words only, once, and round-trips', () => {
    const t = markUncertain('Ravi met Ravindra at Ravi’s door', ['Ravi']);
    expect(t).toBe('[?Ravi?] met Ravindra at Ravi’s door');
    expect(stripUncertain(t)).toBe('Ravi met Ravindra at Ravi’s door');
  });

  it('splits text for highlighting', () => {
    expect(uncertainParts('we went to [?Lonavala?] in [?June?].')).toEqual([
      { text: 'we went to ', uncertain: false },
      { text: 'Lonavala', uncertain: true },
      { text: ' in ', uncertain: false },
      { text: 'June', uncertain: true },
      { text: '.', uncertain: false },
    ]);
  });

  it('ignores regex characters in words', () => {
    expect(markUncertain('cost 5$ (approx)', ['(approx)'])).toBe('cost 5$ [?(approx)?]');
  });
});

describe('MockTranscriber', () => {
  it('makes one segment per 4 s and covers the whole recording', async () => {
    const r = await new MockTranscriber().transcribe({
      audio: new Uint8Array(1),
      mimeType: 'audio/flac',
      language: 'en',
      hints: ['Meera'],
      durationMs: 9500,
    });
    expect(r.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 4000],
      [4000, 8000],
      [8000, 9500],
    ]);
    expect(r.segments[0]!.uncertainWords).toEqual(['Meera']);
  });
});
