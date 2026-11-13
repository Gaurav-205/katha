import { z } from 'zod';

/** Outline shapes (docs/ai-pipeline.md `outline.propose`) and the code checks shared by the worker and the API. */

export const outlineEpisodeSchema = z.object({
  title: z.string().trim().min(1, 'Give each chapter a title').max(80),
  summary: z.string().trim().max(240).default(''),
  claimIds: z.array(z.string()).default([]),
  peopleIds: z.array(z.string()).default([]),
  photoAssetIds: z.array(z.string()).default([]),
  audioSegmentIds: z.array(z.string()).default([]),
});

export const outlineGapSchema = z.object({
  question: z.string().trim().min(1).max(300),
  askPersonIds: z.array(z.string()).default([]),
});

/** Model output. */
export const outlineProposalSchema = z.object({
  episodes: z.array(
    outlineEpisodeSchema.omit({ audioSegmentIds: true }).extend({
      position: z.number().int().min(1),
      audioCandidates: z
        .array(
          z.object({
            transcriptSegmentIds: z.array(z.string()),
            reason: z.string().max(200).default(''),
          }),
        )
        .default([]),
    }),
  ),
  ordering: z.enum(['chronological', 'thematic']).default('chronological'),
  unusedClaimIds: z.array(z.string()).default([]),
  gaps: z.array(outlineGapSchema).default([]),
});

/** Editor save: a whole new outline version. */
export const outlineSaveSchema = z.object({
  baseVersion: z.number().int().min(0),
  ordering: z.enum(['chronological', 'thematic']).default('chronological'),
  episodes: z.array(outlineEpisodeSchema).min(1).max(12),
  gaps: z.array(outlineGapSchema).default([]),
});

export const outlineApproveSchema = z.object({ version: z.number().int().positive() });

export type OutlineEpisode = z.infer<typeof outlineEpisodeSchema>;
export type OutlineProposal = z.infer<typeof outlineProposalSchema>;

export interface OutlineKnown {
  episodeCount: number;
  approvedClaimIds: Set<string>;
  allClaimIds: Set<string>;
  peopleIds: Set<string>;
  photoIds: Set<string>;
  segmentIds: Set<string>;
}

/**
 * Hard rules: exactly the configured number of chapters, every claim exists and is approved, each claim used once,
 * and people/photo/segment ids exist in this project. Returns problems (empty = ok). Missing photos are not an
 * error; they come back as `gaps` for the editor.
 */
export function checkOutline(
  episodes: OutlineEpisode[],
  k: OutlineKnown,
): { problems: string[]; gaps: string[] } {
  const problems: string[] = [];
  const gaps: string[] = [];
  if (episodes.length !== k.episodeCount)
    problems.push(
      `The book needs exactly ${k.episodeCount} chapters (this has ${episodes.length}).`,
    );
  const seen = new Map<string, number>();
  episodes.forEach((e, i) => {
    const n = i + 1;
    for (const id of e.claimIds) {
      if (!k.allClaimIds.has(id))
        problems.push(`Chapter ${n} uses a fact that does not exist (${id}).`);
      else if (!k.approvedClaimIds.has(id))
        problems.push(`Chapter ${n} uses a fact that is not approved yet (${id}).`);
      if (seen.has(id))
        problems.push(`A fact is used in chapter ${seen.get(id)} and chapter ${n}.`);
      seen.set(id, n);
    }
    if (e.peopleIds.some((id) => !k.peopleIds.has(id)))
      problems.push(`Chapter ${n} names a person who is not in this book.`);
    if (e.photoAssetIds.some((id) => !k.photoIds.has(id)))
      problems.push(`Chapter ${n} uses a photo that is not in this book.`);
    if (e.audioSegmentIds.some((id) => !k.segmentIds.has(id)))
      problems.push(`Chapter ${n} uses a recording that is not in this book.`);
    if (e.claimIds.length === 0) gaps.push(`Chapter ${n} has no facts yet.`);
    if (e.photoAssetIds.length === 0) gaps.push(`Chapter ${n} has no photo yet.`);
  });
  return { problems, gaps };
}
