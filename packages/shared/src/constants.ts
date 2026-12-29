/** Working product name (TBD-05). Change it here only. */
export const APP_NAME = 'StoryBook';

/** Days between asking to delete a book and the worker removing it. */
export const BOOK_DELETE_GRACE_DAYS = 7;

/** Job operations the worker knows. Names match docs/architecture.md. */
export const JOB_OPERATIONS = [
  'system.ping',
  'asset.verify',
  'asset.preview',
  'audio.transcode',
  'transcribe',
  'extract.claims',
  'outline.propose',
  'chapter.draft',
  'chapter.check',
  'audio.process',
  'render.proof',
  'render.print',
  'edition.export',
  'asset.delete',
  'project.delete',
] as const;
export type JobOperation = (typeof JOB_OPERATIONS)[number];
