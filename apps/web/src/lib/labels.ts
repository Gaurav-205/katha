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
