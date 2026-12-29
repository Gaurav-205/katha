import type { Sql } from 'postgres';
import type { ObjectStore, TextModel, Transcriber } from '@storybook/shared';
import { assetDelete } from './jobs/asset-delete';
import { assetPreview } from './jobs/asset-preview';
import { assetVerify } from './jobs/asset-verify';
import { audioProcess } from './jobs/audio-process';
import { audioTranscode } from './jobs/audio-transcode';
import { chapterCheck } from './jobs/chapter-check';
import { chapterDraft } from './jobs/chapter-draft';
import { editionExport } from './jobs/edition-export';
import { extractClaims } from './jobs/extract-claims';
import { outlinePropose } from './jobs/outline-propose';
import { projectDelete } from './jobs/project-delete';
import { renderPrint } from './jobs/render-print';
import { transcribe } from './jobs/transcribe';
import type { JobRow, Queue } from './queue';

export interface JobContext {
  workerId: string;
  log: (line: string) => void;
  /** Aborted when the lease is lost; long handlers should stop early. */
  signal: AbortSignal;
  sql: Sql;
  store: ObjectStore;
  queue: Queue;
  transcriber: Transcriber;
  textModel: TextModel;
}

export interface JobResult {
  output: unknown;
  provider?: string;
  model?: string;
  costMicros?: number;
}

/** Handlers must be idempotent: running the same job twice must be harmless. */
export type JobHandler = (job: JobRow, ctx: JobContext) => Promise<JobResult>;

/** Throw this for errors that retrying cannot fix (bad input, unknown operation). */
export class PermanentJobError extends Error {}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('lease lost'));
    });
  });

export const handlers: Record<string, JobHandler> = {
  // No-op used to prove the queue works end to end. `sleepMs` lets tests kill a worker mid-job.
  'system.ping': async (job, ctx) => {
    const sleepMs = Number(job.input.sleepMs ?? 0);
    if (sleepMs > 0) await sleep(Math.min(sleepMs, 60_000), ctx.signal);
    return { output: { pong: true, worker: ctx.workerId } };
  },
  'asset.verify': assetVerify,
  'asset.preview': assetPreview,
  'audio.transcode': audioTranscode,
  transcribe,
  'extract.claims': extractClaims,
  'outline.propose': outlinePropose,
  'chapter.draft': chapterDraft,
  'chapter.check': chapterCheck,
  'audio.process': audioProcess,
  'render.print': renderPrint,
  'edition.export': editionExport,
  'asset.delete': assetDelete,
  'project.delete': projectDelete,
};
