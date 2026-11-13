import { z } from 'zod';
import { PROJECT_STATUSES } from './enums';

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

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
export type ProjectCreate = z.input<typeof projectCreateSchema>;
export type ProjectUpdate = z.input<typeof projectUpdateSchema>;
export type InvitationCreate = z.input<typeof invitationCreateSchema>;
export type PersonCreate = z.input<typeof personCreateSchema>;
