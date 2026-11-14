import { z } from 'zod';

/** Unit QA checklist (product-spec step 13). Every item must be recorded and passed. */
export const QA_ITEMS = [
  ['page_order', 'Page order'],
  ['crop', 'Crop and bleed'],
  ['colour', 'Colour'],
  ['binding', 'Binding'],
  ['button_labels', 'Button labels match chapters'],
  ['every_track', 'Every button plays its chapter'],
  ['volume', 'Volume'],
  ['power', 'Power and battery'],
] as const;
export type QaKey = (typeof QA_ITEMS)[number][0];

/** Allowed payment status moves. A webhook replay or a late, older event changes nothing. */
export const PAYMENT_MOVES: Record<string, string[]> = {
  pending: ['authorised', 'paid', 'failed'],
  authorised: ['paid', 'failed'],
  paid: ['refunded'],
  failed: [],
  refunded: [],
};

export const shippingAddressSchema = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).default(''),
  city: z.string().trim().min(1).max(100),
  postcode: z.string().trim().min(1).max(20),
  country: z.string().trim().length(2, 'Use the 2-letter country code').toUpperCase(),
  phone: z.string().trim().max(30).default(''),
});

export const orderCreateSchema = z.object({
  editionId: z.uuid(),
  copies: z.number().int().min(1).max(20),
  shippingAddress: shippingAddressSchema,
});

export const unitCreateSchema = z.object({
  serial: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{4,40}$/, 'Serial: capital letters, digits and dashes'),
});

export const loadedChecksumsSchema = z.object({
  /** button number -> SHA-256 read back from the module after loading */
  checksums: z.record(z.string().regex(/^\d+$/), z.string().regex(/^[0-9a-f]{64}$/)),
});

export const qaSchema = z.object({
  items: z.array(
    z.object({
      key: z.enum(QA_ITEMS.map(([k]) => k) as [QaKey, ...QaKey[]]),
      passed: z.boolean(),
      note: z.string().trim().max(300).default(''),
    }),
  ),
});

export const shipSchema = z.object({ trackingRef: z.string().trim().min(3).max(80) });
