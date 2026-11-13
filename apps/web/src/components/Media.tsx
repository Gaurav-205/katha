import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fileSizeLabel } from '@storybook/shared';
import { apiFetch } from '../lib/api';
import type { UploadState } from '../lib/upload';
import { Recording } from './Recording';

export interface MediaItem {
  key: string;
  assetId?: string;
  kind: 'photo' | 'audio';
  name: string;
  size: number;
  state: UploadState;
}

/** Shows an ingested photo (preview when ready) or an audio player. Links expire, so they are fetched on demand. */
export function AssetView({
  pid,
  assetId,
  kind,
  speaker = false,
}: {
  pid: string;
  assetId: string;
  kind: 'photo' | 'audio';
  /** The viewer recorded this: they may correct and confirm its transcript. */
  speaker?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const url = useQuery({
    queryKey: ['asset-url', assetId, attempt],
    queryFn: () =>
      apiFetch<{ original: string; preview: string | null }>(
        `/v1/projects/${pid}/assets/${assetId}/url`,
      ),
    staleTime: 4 * 60_000,
  });
  // The preview is made just after the photo is accepted; look again once if it is not there yet.
  useEffect(() => {
    if (kind === 'photo' && url.data && !url.data.preview && attempt < 3) {
      const t = setTimeout(() => setAttempt((a) => a + 1), 2000);
      return () => clearTimeout(t);
    }
  }, [kind, url.data, attempt]);
  if (!url.data)
    return <span className="muted">{url.isError ? 'Could not load' : 'Loading…'}</span>;
  return kind === 'photo' ? (
    <img className="thumb" src={url.data.preview ?? url.data.original} alt="Your photo" />
  ) : (
    <Recording
      pid={pid}
      assetId={assetId}
      src={url.data.original}
      canEdit={speaker}
      isSpeaker={speaker}
    />
  );
}

export function MediaRow({
  pid,
  item,
  onRetry,
  onRemove,
}: {
  pid: string;
  item: MediaItem;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const s = item.state;
  return (
    <li className="media">
      {s.phase === 'ready' && item.assetId ? (
        <AssetView pid={pid} assetId={item.assetId} kind={item.kind} speaker />
      ) : null}
      <div className="media-info">
        <span>
          {item.kind === 'photo' ? 'Photo' : 'Voice note'} · {fileSizeLabel(item.size)}
        </span>
        {s.phase === 'uploading' && (
          <>
            <progress max={100} value={s.pct} aria-label={`Uploading ${item.name}`} />
            <span className="muted">Uploading {s.pct}%</span>
          </>
        )}
        {s.phase === 'checking' && <span className="muted">Checking the file…</span>}
        {s.phase === 'rejected' && <span className="error">{s.message}</span>}
        {s.phase === 'failed' && (
          <>
            <span className="error">{s.message}</span>
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </>
        )}
        {(s.phase === 'ready' || s.phase === 'rejected') && (
          <button type="button" className="link" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    </li>
  );
}
