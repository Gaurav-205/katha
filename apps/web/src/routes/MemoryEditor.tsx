import { useRef, useState, type ChangeEvent } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { FormError } from '../components/FormError';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  CONTEXT_KEYS,
  declaredAudioType,
  DONT_REMEMBER,
  REJECTION_MESSAGES,
  uploadRequestSchema,
  type UploadKind,
} from '@storybook/shared';
import { MediaRow, type MediaItem } from '../components/Media';
import { Recorder } from '../components/Recorder';
import { apiFetch, ApiRequestError } from '../lib/api';
import { uuid } from '../lib/ids';
import { supabase } from '../lib/supabase';
import { uploadToMemory, type UploadState } from '../lib/upload';
import { useAutosave, type SaveStatus } from '../lib/useAutosave';
import { PROMPTS, toFields, type AssetRow, type ContributionRow } from './memory-types';

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved',
  unsaved: 'Saving soon…',
  saving: 'Saving…',
  offline: 'Offline. Saved on this device; we will save it when you are back online.',
  conflict: 'This memory was changed somewhere else.',
  error: 'Could not save. We will keep trying.',
};

export function MemoryEditor({
  pid,
  c,
  assets,
}: {
  pid: string;
  c: ContributionRow;
  assets: AssetRow[];
}) {
  const qc = useQueryClient();
  const auto = useAutosave(pid, c.id, { fields: toFields(c), version: c.version });
  const [submitted, setSubmitted] = useState(c.visibility === 'submitted');
  const [submitError, setSubmitError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<MediaItem[]>(() =>
    assets.map((a) => ({
      key: a.id,
      assetId: a.id,
      kind: a.kind,
      name: a.kind,
      size: Number(a.byte_size ?? 0),
      state: stateFromRow(a),
    })),
  );
  const blobs = useRef(new Map<string, { blob: Blob; mime: string }>());
  const f = auto.fields;

  const setItem = (key: string, patch: Partial<MediaItem>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  function start(kind: UploadKind, blob: Blob, mimeType: string, name: string) {
    const check = uploadRequestSchema.safeParse({
      contributionId: c.id,
      kind,
      mimeType,
      byteSize: blob.size || 1,
    });
    const key = uuid();
    if (!check.success) {
      setItems((l) => [
        ...l,
        {
          key,
          kind,
          name,
          size: blob.size,
          state: { phase: 'rejected', message: check.error.issues[0]!.message },
        },
      ]);
      return;
    }
    blobs.current.set(key, { blob, mime: mimeType });
    setItems((l) => [
      ...l,
      { key, kind, name, size: blob.size, state: { phase: 'uploading', pct: 0 } },
    ]);
    void run(key, kind);
  }

  async function run(key: string, kind: UploadKind, assetId?: string) {
    const b = blobs.current.get(key)!;
    await uploadToMemory({
      pid,
      cid: c.id,
      kind,
      blob: b.blob,
      mimeType: b.mime,
      assetId,
      onAssetId: (id) => setItem(key, { assetId: id }),
      onState: (state: UploadState) => setItem(key, { state }),
    });
  }

  function onFiles(kind: UploadKind) {
    return (e: ChangeEvent<HTMLInputElement>) => {
      for (const file of Array.from(e.target.files ?? [])) {
        const type =
          kind === 'audio'
            ? declaredAudioType(file.type, file.name)
            : file.type || 'application/octet-stream';
        start(kind, file, type, file.name);
      }
      e.target.value = '';
    };
  }

  async function remove(item: MediaItem) {
    if (item.assetId) {
      try {
        await apiFetch(`/v1/projects/${pid}/assets/${item.assetId}`, { method: 'DELETE' });
      } catch (e) {
        return setSubmitError(e instanceof Error ? e.message : 'Could not remove it.');
      }
    }
    setItems((l) => l.filter((i) => i.key !== item.key));
  }

  async function submit() {
    setSubmitError(undefined);
    if (items.some((i) => i.state.phase === 'uploading' || i.state.phase === 'checking')) {
      return setSubmitError('Please wait for your files to finish uploading.');
    }
    setBusy(true);
    try {
      const version = await auto.flush();
      const r = await apiFetch<{ version: number }>(
        `/v1/projects/${pid}/contributions/${c.id}/submit`,
        { body: { version } },
      );
      auto.setVersion(r.version);
      setSubmitted(true);
      await qc.invalidateQueries({ queryKey: ['my-memories', pid] });
    } catch (e) {
      setSubmitError(
        e instanceof ApiRequestError || e instanceof Error
          ? e.message
          : 'We could not submit your memory. Your draft is safe. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function reloadLatest() {
    const { data } = await supabase
      .from('contributions')
      .select('title, body_text, context, exclude_from_book, version')
      .eq('id', c.id)
      .single();
    if (data)
      auto.discardLocal({
        fields: toFields(data as ContributionRow),
        version: data.version as number,
      });
  }

  const ctx = (k: string) => f.context[k] ?? '';
  const setCtx = (k: string, v: string) => auto.update({ context: { ...f.context, [k]: v } });
  const photos = items.filter((i) => i.kind === 'photo');
  const voices = items.filter((i) => i.kind === 'audio');

  return (
    <section aria-labelledby="memory-title">
      <p>
        <Link to={`/books/${pid}`}>← Back to the book</Link>
      </p>
      <h1 id="memory-title">{submitted ? 'Your memory' : 'Add a memory'}</h1>
      <p className="muted" role="status" aria-live="polite" data-testid="save-status">
        {submitted
          ? 'Submitted. Changes still save automatically. '
          : 'Private draft: only you can see it until you submit. '}
        {STATUS_TEXT[auto.status]}
      </p>

      {c.source_call_id && !submitted && (
        <Banner
          status="info"
          title="From your group call"
          description="These are your words as they were written down. Fix anything wrong, remove what you do not want, then submit."
        />
      )}

      {auto.status === 'conflict' && (
        <div className="card" role="alert">
          <p>
            This memory was changed on another device or tab. Your unsaved text from this device is
            below so you can copy it.
          </p>
          {auto.localCopy?.bodyText && (
            <textarea
              readOnly
              aria-label="Your unsaved text"
              value={auto.localCopy.bodyText}
              rows={4}
            />
          )}
          <Button label="Load the latest saved version" onClick={reloadLatest} />
        </div>
      )}

      <h2>A photo</h2>
      <ul className="media-list">
        {photos.map((i) => (
          <MediaRow
            key={i.key}
            pid={pid}
            item={i}
            onRetry={() => void run(i.key, 'photo', i.assetId)}
            onRemove={() => void remove(i)}
          />
        ))}
      </ul>
      <label className="button">
        {photos.length ? 'Add more photos' : 'Add a photo'}
        <input
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={onFiles('photo')}
        />
      </label>

      <h2>Your memory</h2>
      <p className="muted">Tell it your way: record your voice, type, or both.</p>
      <ul className="media-list">
        {voices.map((i) => (
          <MediaRow
            key={i.key}
            pid={pid}
            item={i}
            onRetry={() => void run(i.key, 'audio', i.assetId)}
            onRemove={() => void remove(i)}
          />
        ))}
      </ul>
      <Recorder onUse={(blob, mime) => start('audio', blob, mime, 'recording')} />
      <label className="link-like">
        Or upload a voice note
        <input
          className="visually-hidden"
          type="file"
          accept="audio/*"
          onChange={onFiles('audio')}
        />
      </label>
      <div className="field">
        <label htmlFor="body">Write it down</label>
        <textarea
          id="body"
          rows={c.source_call_id ? 14 : 6}
          value={f.bodyText}
          onChange={(e) => auto.update({ bodyText: e.target.value })}
        />
      </div>

      <details className="card">
        <summary>Add more detail (optional)</summary>
        <div className="field">
          <label htmlFor="title">A short title</label>
          <input
            id="title"
            value={f.title}
            onChange={(e) => auto.update({ title: e.target.value })}
          />
        </div>
        {CONTEXT_KEYS.map((k) => {
          const dont = ctx(k) === DONT_REMEMBER;
          return (
            <div className="field" key={k}>
              <label htmlFor={`ctx-${k}`}>{PROMPTS[k]}</label>
              <textarea
                id={`ctx-${k}`}
                rows={2}
                disabled={dont}
                value={dont ? '' : ctx(k)}
                onChange={(e) => setCtx(k, e.target.value)}
              />
              <div className="check">
                <input
                  id={`dr-${k}`}
                  type="checkbox"
                  checked={dont}
                  onChange={(e) => setCtx(k, e.target.checked ? DONT_REMEMBER : '')}
                />
                <label htmlFor={`dr-${k}`}>I don't remember</label>
              </div>
            </div>
          );
        })}
        <CheckboxInput
          label="Keep this out of the book"
          value={f.excludeFromBook}
          onChange={(checked) => auto.update({ excludeFromBook: checked })}
        />
        <p className="hint">The editors may read it for background, but it will not be printed.</p>
      </details>

      <FormError message={submitError} />
      {!submitted ? (
        <Button
          label={busy ? 'Submitting…' : 'Submit'}
          variant="primary"
          onClick={submit}
          isDisabled={busy}
        />
      ) : (
        <p className="card" role="status">
          Thank you. The organiser can see this memory now.{' '}
          <Link to={`/books/${pid}/memories/new`}>Add another memory</Link>
        </p>
      )}
    </section>
  );
}

function stateFromRow(a: AssetRow): UploadState {
  if (a.status === 'ingested') return { phase: 'ready' };
  if (a.status === 'rejected')
    return {
      phase: 'rejected',
      message: REJECTION_MESSAGES[a.rejection_reason ?? ''] ?? 'This file was not accepted.',
    };
  return {
    phase: 'rejected',
    message: 'This upload did not finish. Remove it and add the file again.',
  };
}
