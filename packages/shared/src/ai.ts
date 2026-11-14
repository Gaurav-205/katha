import { z } from 'zod';
import { CLAIM_TYPES, DATE_PRECISIONS } from './enums';

/** Contracts for model output (docs/ai-pipeline.md "Job contracts"). Every model response is validated with these. */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const claimDateSchema = z.object({
  text: z.string().max(80).default(''),
  start: isoDate.nullable().default(null),
  end: isoDate.nullable().default(null),
  precision: z.enum(DATE_PRECISIONS).default('unknown'),
  fromMetadataOnly: z.boolean().default(false),
});

/** Where a claim comes from. Exactly one reference, plus the words quoted from it. */
export const claimSourceSchema = z
  .object({
    transcriptSegmentId: z.string().optional(),
    contributionId: z.string().optional(),
    assetId: z.string().optional(),
    excerpt: z.string().min(1).max(1000),
  })
  .refine(
    (s) => [s.transcriptSegmentId, s.contributionId, s.assetId].filter(Boolean).length === 1,
    {
      message: 'each source references exactly one segment, contribution or photo',
    },
  );

export const extractedClaimSchema = z.object({
  statement: z.string().min(1).max(500),
  type: z.enum(CLAIM_TYPES),
  people: z.array(z.string()).default([]),
  date: claimDateSchema.default({
    text: '',
    start: null,
    end: null,
    precision: 'unknown',
    fromMetadataOnly: false,
  }),
  location: z.string().max(200).default(''),
  quote: z.string().max(1000).nullable().default(null),
  /** Person id of whoever reported the feeling, or "author". */
  feelingOwner: z.string().nullable().default(null),
  sources: z.array(claimSourceSchema).min(1),
});

export const extractClaimsOutputSchema = z.object({
  claims: z.array(extractedClaimSchema).max(60),
  newPeopleMentioned: z
    .array(z.object({ name: z.string().min(1).max(80), context: z.string().max(300).default('') }))
    .default([]),
  possibleConflicts: z
    .array(
      z.object({
        description: z.string().max(500),
        relatedStatements: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

export type ExtractedClaim = z.infer<typeof extractedClaimSchema>;
export type ExtractClaimsOutput = z.infer<typeof extractClaimsOutputSchema>;

/** The user message sent to the model for one contribution. */
export interface ExtractClaimsInput {
  project: { outputLanguage: string; people: { id: string; name: string; aliases: string[] }[] };
  contribution: {
    id: string;
    author: { id: string; name: string };
    context: Record<string, string>;
    text: string;
    transcriptSegments: { id: string; text: string; startMs: number; endMs: number }[];
    photos: { assetId: string; caption: string; exifDate: string | null }[];
  };
}
