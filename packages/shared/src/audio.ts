import { z } from 'zod';

/** TBD-13 defaults (decisions.md): confirm by listening on the real speaker. The worker can override via env. */
export const AUDIO_SPEC = {
  integratedLufs: -16,
  truePeakDb: -1.5,
  loudnessRange: 11,
  sampleRate: 44100,
  channels: 1,
  bitrate: '128k',
  fadeMs: 40,
} as const;

export const TRACK_TREATMENTS = ['hear_the_memory', 'hear_the_chapter'] as const;

export const trackCreateSchema = z
  .object({
    episodeId: z.uuid(),
    sourceAssetId: z.uuid(),
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    treatment: z.enum(TRACK_TREATMENTS).default('hear_the_memory'),
    noiseReduction: z.boolean().default(false),
  })
  .refine((v) => v.endMs - v.startMs >= 1000, {
    path: ['endMs'],
    message: 'A clip must be at least one second long.',
  });

export const trackTrimSchema = z
  .object({
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    noiseReduction: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .refine((v) => v.endMs - v.startMs >= 1000, {
    path: ['endMs'],
    message: 'A clip must be at least one second long.',
  });

export const trackDecisionSchema = z.object({
  version: z.number().int().positive(),
  /** The checksum of the processed file the speaker listened to. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  reason: z.string().trim().max(500).default(''),
});
