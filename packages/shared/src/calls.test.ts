import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bookRequestSchema, callScheduleSchema, isMeetingUrl, splitEmails } from './calls';

describe('meeting links', () => {
  it('accepts known meeting services over https only', () => {
    for (const ok of [
      'https://meet.google.com/abc-defg-hij',
      'https://us02web.zoom.us/j/123?pwd=x',
      'https://teams.microsoft.com/l/meetup-join/1',
    ])
      expect(isMeetingUrl(ok), ok).toBe(true);
    for (const bad of [
      'http://meet.google.com/abc',
      'javascript:alert(1)',
      'https://meet.google.com.evil.test/abc',
      'https://evilzoom.us/j/1',
      'https://meet.google.com@evil.test/abc',
      'https://user:pw@meet.google.com/abc',
      'https://meet.google.com:8443/abc',
      'not a link',
    ])
      expect(isMeetingUrl(bad), bad).toBe(false);
  });

  it('keeps the checked address, not the pasted text around it', () => {
    const parsed = callScheduleSchema.parse({
      scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      meetingUrl: 'https://meet.google.com/a\n\nGo to https://evil.test',
      version: 1,
    });
    expect(parsed.meetingUrl).not.toMatch(/\s/);
    expect(new URL(parsed.meetingUrl).hostname).toBe('meet.google.com');
  });

  it('a call must be in the future', () => {
    const at = (ms: number) => ({
      scheduledAt: new Date(Date.now() + ms).toISOString(),
      meetingUrl: 'https://meet.google.com/abc',
      version: 1,
    });
    expect(callScheduleSchema.safeParse(at(3_600_000)).success).toBe(true);
    expect(callScheduleSchema.safeParse(at(-60_000)).success).toBe(false);
    expect(callScheduleSchema.safeParse(at(400 * 86_400_000)).success).toBe(false);
  });
});

describe('book request', () => {
  const base = { id: randomUUID(), title: 'T', preferredTimes: 'Sunday', termsAccepted: true };
  it('lower-cases and de-duplicates friends, and caps how many', () => {
    const r = bookRequestSchema.parse({
      ...base,
      friendEmails: ['A@x.com ', 'a@x.com', 'b@x.com'],
    });
    expect(r.friendEmails).toEqual(['a@x.com', 'b@x.com']);
    const many = Array.from({ length: 15 }, (_, i) => `f${i}@x.com`);
    expect(bookRequestSchema.safeParse({ ...base, friendEmails: many }).success).toBe(false);
  });
  it('refuses an unknown style, a made-up time zone and missing terms', () => {
    expect(bookRequestSchema.safeParse({ ...base, styleInterest: 'anime' }).success).toBe(false);
    expect(bookRequestSchema.safeParse({ ...base, timeZone: 'Mars/Base' }).success).toBe(false);
    expect(bookRequestSchema.safeParse({ ...base, termsAccepted: false }).success).toBe(false);
  });
  it('splits pasted addresses', () => {
    expect(splitEmails('a@x.com, b@x.com\nc@x.com;  d@x.com ')).toEqual([
      'a@x.com',
      'b@x.com',
      'c@x.com',
      'd@x.com',
    ]);
  });
});
