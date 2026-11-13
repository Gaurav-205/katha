// Mirrors of the SQL enums in supabase/migrations. enums.test.ts fails if they drift.
export const PROJECT_STATUSES = [
  'DRAFT',
  'COLLECTING',
  'FACT_REVIEW',
  'OUTLINE_APPROVED',
  'CHAPTER_REVIEW',
  'PROOF_REVIEW',
  'APPROVED_EDITION',
  'IN_PRODUCTION',
  'QA_PASSED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const;
export const MEMBER_ROLES = ['organiser', 'contributor', 'editor'] as const;
export const ASSET_KINDS = ['photo', 'audio', 'document', 'render', 'export'] as const;
export const ASSET_STATUSES = ['pending_upload', 'ingested', 'rejected', 'deleted'] as const;
export const CONTRIBUTION_VISIBILITIES = ['private_draft', 'submitted'] as const;
export const CLAIM_TYPES = ['event', 'relationship', 'quote', 'feeling', 'detail'] as const;
export const CLAIM_STATUSES = [
  'contributor_reported',
  'corroborated',
  'disputed',
  'unresolved',
  'approved',
  'excluded',
] as const;
export const CLAIM_RESOLUTIONS = [
  'single_account',
  'approximate',
  'both_perspectives',
  'excluded',
] as const;
export const DATE_PRECISIONS = ['day', 'month', 'season', 'year', 'unknown'] as const;
export const QUESTION_STATUSES = ['open', 'answered', 'dismissed'] as const;
export const OUTLINE_STATUSES = ['draft', 'approved', 'superseded'] as const;
export const REVISION_STATUSES = ['draft', 'in_review', 'approved', 'superseded'] as const;
export const REVIEW_DECISIONS = ['approved', 'objected'] as const;
export const CONSENT_PURPOSES = [
  'collect',
  'publish_photo',
  'publish_voice',
  'publish_story',
  'portrayal',
] as const;
export const CONSENT_DECISIONS = ['granted', 'refused'] as const;
export const TRACK_STATUSES = ['candidate', 'processing', 'ready', 'approved', 'rejected'] as const;
export const EDITION_STATUSES = ['candidate', 'approved', 'invalidated', 'superseded'] as const;
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export const PAYMENT_STATUSES = ['pending', 'authorised', 'paid', 'refunded', 'failed'] as const;
export const FULFILMENT_STATUSES = [
  'not_started',
  'printing',
  'assembling',
  'qa',
  'shipped',
  'delivered',
  'returned',
] as const;

/** SQL enum type name -> TypeScript mirror. Used by the drift test. */
export const SQL_ENUMS = {
  project_status: PROJECT_STATUSES,
  member_role: MEMBER_ROLES,
  asset_kind: ASSET_KINDS,
  asset_status: ASSET_STATUSES,
  contribution_visibility: CONTRIBUTION_VISIBILITIES,
  claim_type: CLAIM_TYPES,
  claim_status: CLAIM_STATUSES,
  claim_resolution: CLAIM_RESOLUTIONS,
  date_precision: DATE_PRECISIONS,
  question_status: QUESTION_STATUSES,
  outline_status: OUTLINE_STATUSES,
  revision_status: REVISION_STATUSES,
  review_decision: REVIEW_DECISIONS,
  consent_purpose: CONSENT_PURPOSES,
  consent_decision: CONSENT_DECISIONS,
  track_status: TRACK_STATUSES,
  edition_status: EDITION_STATUSES,
  job_status: JOB_STATUSES,
  payment_status: PAYMENT_STATUSES,
  fulfilment_status: FULFILMENT_STATUSES,
} as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type AssetKind = (typeof ASSET_KINDS)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
