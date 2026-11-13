/** Working product name (TBD-05). Change it here only. */
export const APP_NAME = 'StoryBook';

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
] as const;
export type JobOperation = (typeof JOB_OPERATIONS)[number];
