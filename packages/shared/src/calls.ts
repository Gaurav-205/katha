import { z } from 'zod';

/** What the group would like the book to look like. Interest only: every book prints in Classic for now (TBD-04). */
export const STYLE_INTERESTS = ['classic', 'comic', 'fantasy'] as const;
export type StyleInterest = (typeof STYLE_INTERESTS)[number];

export type CallStatus = 'requested' | 'scheduled' | 'done' | 'cancelled';

/** The organiser plus fourteen friends. */
export const MAX_REQUEST_FRIENDS = 14;
/** We promise an answer within a day; older requests are flagged to staff. */
export const CALL_REPLY_HOURS = 24;

/** Members click this link, so only known meeting services are allowed. */
const MEETING_HOSTS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com'];

export function isMeetingUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    !u.username &&
    !u.password &&
    !u.port &&
    (MEETING_HOSTS.includes(u.hostname) || u.hostname.endsWith('.zoom.us'))
  );
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const text = (max: number) => z.string().trim().max(max);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));

/** One form that starts a book: the brief, the friends and when a call suits. */
export const bookRequestSchema = z.object({
  /** Chosen by the client, so sending the form twice makes one book. */
  id: z.uuid(),
  title: text(120).min(1, 'Give the book a title'),
  occasion: text(120).default(''),
  styleInterest: z.enum(STYLE_INTERESTS).default('classic'),
  friendEmails: z
    .array(email)
    .max(MAX_REQUEST_FRIENDS, `You can invite up to ${MAX_REQUEST_FRIENDS} friends here`)
    .default([])
    .transform((all) => [...new Set(all)]),
  preferredTimes: text(500).min(1, 'Tell us when a call suits your group'),
  timeZone: z
    .string()
    .max(64)
    .refine(isTimeZone, 'We do not know this time zone')
    .default('Asia/Kolkata'),
  termsAccepted: z.literal(true, { error: 'Please accept the terms to continue' }),
});

const version = z.number().int().positive();

export const callScheduleSchema = z.object({
  scheduledAt: z.iso
    .datetime({ offset: true, error: 'Choose a date and time' })
    .refine((v) => Date.parse(v) > Date.now(), 'Choose a time in the future')
    .refine((v) => Date.parse(v) < Date.now() + 180 * 86_400_000, 'That is too far away'),
  meetingUrl: z
    .string()
    .trim()
    .max(500)
    .refine(isMeetingUrl, 'Use an https link from Google Meet, Zoom or Teams')
    // Keep what was checked: URL() ignores line breaks and backslashes that the pasted text may hold.
    .transform((v) => new URL(v).href),
  version,
});

export const callCancelSchema = z.object({ version });

/** Splits what people paste ("a@x.com, b@x.com" or one per line) into addresses. */
export const splitEmails = (value: string) =>
  value
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
