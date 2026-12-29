import { z } from 'zod';
import { CLAIM_RESOLUTIONS, CLAIM_TYPES, DATE_PRECISIONS, PROJECT_STATUSES } from './enums';
import { DECLARED_TYPES, MAX_BYTES, UPLOAD_KINDS } from './media';

const text = (max: number) => z.string().trim().max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-31');

export const profileUpdateSchema = z.object({
  displayName: text(80).min(1, 'Tell us what to call you'),
  /** D-10: contributors must confirm they are 18 or older. */
  adultAttested: z.literal(true, { error: 'You must be 18 or older to take part' }),
});

export const projectCreateSchema = z.object({
  title: text(120).min(1, 'Give the book a title'),
  occasion: text(120).default(''),
  intendedReader: text(200).default(''),
  groupName: text(120).default(''),
  periodText: text(120).default(''),
  finishBy: isoDate.nullable().default(null),
  contributionDeadline: isoDate.nullable().default(null),
  revisionRounds: z.number().int().min(0).max(5).default(2),
  termsAccepted: z.literal(true, { error: 'Please accept the terms to continue' }),
});

export const projectUpdateSchema = projectCreateSchema
  .omit({ termsAccepted: true })
  .partial()
  .extend({ version: z.number().int().positive() });

/** Typing the title is the confirmation. */
export const bookDeletionSchema = z.object({ title: z.string().min(1).max(200) });

export const transitionSchema = z.object({
  to: z.enum(PROJECT_STATUSES),
  version: z.number().int().positive(),
});

export const invitationCreateSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')),
  /** Organisers invite contributors; only staff may invite editors. */
  role: z.enum(['contributor', 'editor']).default('contributor'),
});

/** 32 random bytes, base64url = 43 characters. */
export const invitationClaimSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export const personCreateSchema = z.object({
  displayName: text(80).min(1, 'Enter a name'),
  relationshipContext: text(300).default(''),
});

export const personUpdateSchema = personCreateSchema
  .partial()
  .extend({ version: z.number().int().positive() });

/** Context prompts on a memory (product-spec screen 3). Each answer is text or "I don't remember". */
export const CONTEXT_KEYS = [
  'who',
  'when',
  'where',
  'before',
  'misunderstood',
  'recognisable',
] as const;
export const DONT_REMEMBER = 'dont_remember';
const contextAnswer = z.union([z.literal(DONT_REMEMBER), text(2000)]);
export const contributionContextSchema = z.partialRecord(z.enum(CONTEXT_KEYS), contextAnswer);

const contributionFields = {
  title: text(160),
  bodyText: text(20_000),
  context: contributionContextSchema,
  excludeFromBook: z.boolean(),
};

/** The client picks the id, so a retried create cannot make a second draft. */
export const contributionCreateSchema = z.object({ id: z.uuid(), ...contributionFields }).partial({
  title: true,
  bodyText: true,
  context: true,
  excludeFromBook: true,
});

export const contributionUpdateSchema = z
  .object(contributionFields)
  .partial()
  .extend({ version: z.number().int().positive() });

export const contributionSubmitSchema = z.object({ version: z.number().int().positive() });

export const uploadRequestSchema = z
  .object({
    contributionId: z.uuid(),
    kind: z.enum(UPLOAD_KINDS),
    mimeType: z.string().trim().toLowerCase(),
    byteSize: z.number().int().positive(),
  })
  .superRefine((v, ctx) => {
    if (!DECLARED_TYPES[v.kind].includes(v.mimeType.split(';')[0]!)) {
      ctx.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message:
          v.kind === 'photo'
            ? 'Please choose a JPEG, PNG or WebP photo.'
            : 'This audio format is not supported.',
      });
    }
    if (v.byteSize > MAX_BYTES[v.kind]) {
      ctx.addIssue({
        code: 'custom',
        path: ['byteSize'],
        message:
          v.kind === 'photo'
            ? 'Photos can be up to 25 MB.'
            : 'Voice notes can be up to 100 MB (about an hour).',
      });
    }
  });

export const uploadCompleteSchema = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });

export const segmentCorrectionSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'A segment cannot be empty. Use the original words if unsure.')
    .max(5000),
  version: z.number().int().positive(),
});

const version = z.number().int().positive();
const optDate = isoDate.nullable().optional();

export const claimUpdateSchema = z.object({
  statement: text(500).min(1).optional(),
  type: z.enum(CLAIM_TYPES).optional(),
  dateText: text(80).optional(),
  dateStart: optDate,
  dateEnd: optDate,
  datePrecision: z.enum(DATE_PRECISIONS).optional(),
  location: text(200).optional(),
  version,
});

export const claimApproveSchema = z.object({ version });

export const claimResolveSchema = z
  .object({
    resolution: z.enum(CLAIM_RESOLUTIONS),
    note: text(500).default(''),
    /** single_account: the source whose account is kept */
    keepSourceId: z.uuid().optional(),
    /** approximate: the wider date the group agreed */
    dateText: text(80).optional(),
    dateStart: optDate,
    dateEnd: optDate,
    datePrecision: z.enum(DATE_PRECISIONS).optional(),
    version,
  })
  .superRefine((v, ctx) => {
    if (v.resolution === 'single_account' && !v.keepSourceId)
      ctx.addIssue({
        code: 'custom',
        path: ['keepSourceId'],
        message: 'Choose whose account to keep.',
      });
    if (v.resolution === 'approximate' && !v.dateText)
      ctx.addIssue({
        code: 'custom',
        path: ['dateText'],
        message: 'Write the wider date, e.g. "late summer 2019".',
      });
  });

export const claimMergeSchema = z.object({ otherClaimId: z.uuid(), version });

export const questionAnswerSchema = z.object({
  answer: text(2000).min(1, 'Write an answer, or say you do not remember.'),
});

export const photoDecisionSchema = z
  .object({
    decision: z.enum(['smaller', 'replace', 'accept', 'exclude']),
    note: z.string().trim().max(300).default(''),
  })
  .refine((v) => v.decision !== 'accept' || v.note.length > 0, {
    path: ['note'],
    message: 'Say why the low resolution is acceptable.',
  });

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
export type ProjectCreate = z.input<typeof projectCreateSchema>;
export type ProjectUpdate = z.input<typeof projectUpdateSchema>;
export type InvitationCreate = z.input<typeof invitationCreateSchema>;
export type PersonCreate = z.input<typeof personCreateSchema>;
