const STATUS: Record<string, string> = {
  DRAFT: 'Draft',
  COLLECTING: 'Collecting memories',
  FACT_REVIEW: 'Checking the facts',
  OUTLINE_APPROVED: 'Outline approved',
  CHAPTER_REVIEW: 'Reviewing chapters',
  PROOF_REVIEW: 'Reviewing proofs',
  APPROVED_EDITION: 'Approved',
  IN_PRODUCTION: 'Being made',
  QA_PASSED: 'Checked',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
export const statusLabel = (s: string) => STATUS[s] ?? s;

export const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';

/** Date and time in the reader's own time zone, or in the one given, always naming the zone. */
export const formatDateTime = (iso: string | null, timeZone?: string) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
        timeZone,
      })
    : '—';

/** "1 word", "3 words". */
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
