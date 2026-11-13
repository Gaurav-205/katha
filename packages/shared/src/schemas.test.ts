import { describe, expect, it } from 'vitest';
import { contributionUpdateSchema, uploadRequestSchema } from './schemas';

const base = {
  contributionId: '7f1e3c1a-2b4d-4e5f-8a9b-0c1d2e3f4a5b',
  kind: 'photo' as const,
  mimeType: 'image/jpeg',
  byteSize: 1000,
};

describe('upload request rules', () => {
  it('accepts a normal photo and an audio recording with codec suffix', () => {
    expect(uploadRequestSchema.safeParse(base).success).toBe(true);
    expect(
      uploadRequestSchema.safeParse({ ...base, kind: 'audio', mimeType: 'audio/webm;codecs=opus' })
        .success,
    ).toBe(true);
  });

  it('refuses oversize and wrong declared types with plain messages', () => {
    const big = uploadRequestSchema.safeParse({ ...base, byteSize: 26 * 1024 * 1024 });
    expect(big.error?.issues[0]?.message).toBe('Photos can be up to 25 MB.');
    const heic = uploadRequestSchema.safeParse({ ...base, mimeType: 'image/heic' });
    expect(heic.error?.issues[0]?.message).toMatch(/JPEG, PNG or WebP/);
    expect(
      uploadRequestSchema.safeParse({ ...base, kind: 'audio', mimeType: 'image/jpeg' }).success,
    ).toBe(false);
  });
});

describe('contribution context', () => {
  it('allows "I don\'t remember" and rejects unknown prompts', () => {
    expect(
      contributionUpdateSchema.safeParse({
        version: 1,
        context: { when: 'dont_remember', who: 'Ravi' },
      }).success,
    ).toBe(true);
    expect(contributionUpdateSchema.safeParse({ version: 1, context: { mood: 'x' } }).success).toBe(
      false,
    );
  });
});

import { declaredAudioType } from './media';
describe('declaredAudioType', () => {
  it('maps container types and empty types from the file name', () => {
    expect(declaredAudioType('video/webm', 'v.webm')).toBe('audio/webm');
    expect(declaredAudioType('', 'Voice 001.M4A')).toBe('audio/mp4');
    expect(declaredAudioType('audio/mpeg', 'x.mp3')).toBe('audio/mpeg');
    expect(declaredAudioType('', 'noext')).toBe('application/octet-stream');
  });
});
