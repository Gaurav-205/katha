import { CONTEXT_KEYS } from '@storybook/shared';
import type { MemoryFields } from '../lib/useAutosave';

export const PROMPTS: Record<(typeof CONTEXT_KEYS)[number], string> = {
  who: 'Who appears?',
  when: 'Roughly when was this?',
  where: 'Where was it?',
  before: 'What happened just before?',
  misunderstood: 'What did you misunderstand at the time?',
  recognisable: 'Which detail would your friends recognise?',
};

export interface ContributionRow {
  id: string;
  author_id: string;
  title: string;
  body_text: string;
  context: Record<string, string>;
  exclude_from_book: boolean;
  visibility: 'private_draft' | 'submitted';
  version: number;
  /** Set when these words came from the group call. */
  source_call_id: string | null;
}
export interface AssetRow {
  id: string;
  kind: 'photo' | 'audio';
  status: string;
  rejection_reason: string | null;
  byte_size: number | null;
}

export const toFields = (c: ContributionRow): MemoryFields => ({
  title: c.title,
  bodyText: c.body_text,
  context: c.context ?? {},
  excludeFromBook: c.exclude_from_book,
});
