import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatClock, stripUncertain, uncertainParts } from '@storybook/shared';
import { apiFetch, ApiRequestError } from '../lib/api';
import { supabase } from '../lib/supabase';

interface Segment {
  id: string;
  idx: number;
  start_ms: number;
  end_ms: number;
  original_text: string;
  text: string;
  version: number;
}
interface Edit {
  segment_id: string;
  version: number;
  previous_text: string;
  edited_at: string;
}

function useTranscript(assetId: string) {
  return useQuery({
    queryKey: ['transcript', assetId],
    queryFn: async () => {
      const { data: t } = await supabase
        .from('transcripts')
        .select('id, speaker_confirmed_at')
        .eq('asset_id', assetId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!t) return null;
      const [segs, edits] = await Promise.all([
        supabase
          .from('transcript_segments')
          .select('id, idx, start_ms, end_ms, original_text, text, version')
          .eq('transcript_id', t.id)
          .order('idx'),
        supabase
          .from('transcript_segment_edits')
          .select(
            'segment_id, version, previous_text, edited_at, transcript_segments!inner(transcript_id)',
          )
          .eq('transcript_segments.transcript_id', t.id)
          .order('version'),
      ]);
      if (segs.error) throw segs.error;
      return {
        id: t.id as string,
        confirmed: !!t.speaker_confirmed_at,
        segments: segs.data as Segment[],
        edits: (edits.data ?? []) as unknown as Edit[],
      };
    },
    // Transcription runs in the background; look again until it appears (stops after ~2 minutes).
    refetchInterval: (q) => (q.state.data === null && q.state.dataUpdateCount < 60 ? 2000 : false),
  });
}

/**
 * A recording with its transcript. Each segment plays exactly its own time range. The speaker (and editors)
 * can correct segments; uncertain words are highlighted; corrections keep a visible history.
 */
export function Recording({
  pid,
  assetId,
  src,
  canEdit,
  isSpeaker,
}: {
  pid: string;
  assetId: string;
  src: string;
  canEdit: boolean;
  isSpeaker: boolean;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);
  const transcript = useTranscript(assetId);
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const [openedAt] = useState(Date.now);

  function play(seg: Segment) {
    const el = audio.current;
    if (!el) return;
    el.currentTime = seg.start_ms / 1000;
    stopAt.current = seg.end_ms / 1000;
    void el.play();
  }

  async function confirm(id: string) {
    setError(undefined);
    try {
      await apiFetch(`/v1/projects/${pid}/transcripts/${id}/confirm`, { body: {} });
      await qc.invalidateQueries({ queryKey: ['transcript', assetId] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm.');
    }
  }

  const t = transcript.data;
  return (
    <div className="recording">
      <audio
        ref={audio}
        controls
        preload="metadata"
        src={src}
        aria-label="Voice note"
        onTimeUpdate={(e) => {
          if (stopAt.current !== null && e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }}
      />
      {transcript.isPending || t === null ? (
        <p className="muted" role="status">
          {t === null && Date.now() - openedAt > 120_000
            ? 'The transcript is taking a while. Reload the page later.'
            : 'Writing out your words…'}
        </p>
      ) : t ? (
        <div className="transcript" aria-label="Transcript">
          {canEdit && (
            <p className="hint">
              Check the words, especially names and places. Highlighted words are ones we were
              unsure about.
            </p>
          )}
          <ol className="segments">
            {t.segments.map((s) => (
              <SegmentRow
                key={s.id}
                pid={pid}
                transcriptId={t.id}
                seg={s}
                edits={t.edits.filter((e) => e.segment_id === s.id)}
                canEdit={canEdit}
                onPlay={() => play(s)}
                assetId={assetId}
              />
            ))}
          </ol>
          {isSpeaker &&
            (t.confirmed ? (
              <p className="badge" role="status">
                Transcript confirmed
              </p>
            ) : (
              <button type="button" onClick={() => void confirm(t.id)}>
                Confirm my transcript
              </button>
            ))}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Highlighted({ text }: { text: string }) {
  return (
    <>
      {uncertainParts(text).map((p, i) =>
        p.uncertain ? (
          <mark key={i} title="We were unsure about this word">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function SegmentRow({
  pid,
  transcriptId,
  seg,
  edits,
  canEdit,
  onPlay,
  assetId,
}: {
  pid: string;
  transcriptId: string;
  seg: Segment;
  edits: Edit[];
  canEdit: boolean;
  onPlay: () => void;
  assetId: string;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await apiFetch(`/v1/projects/${pid}/transcripts/${transcriptId}/segments/${seg.id}`, {
        method: 'PATCH',
        body: { text: draft, version: seg.version },
      });
      setEditing(false);
    } catch (e) {
      setError(
        e instanceof ApiRequestError && e.status === 409
          ? 'Someone changed this line meanwhile. We loaded the latest; please check it and edit again.'
          : e instanceof Error
            ? e.message
            : 'Could not save.',
      );
      if (e instanceof ApiRequestError && e.status === 409) setEditing(false);
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: ['transcript', assetId] });
    }
  }

  return (
    <li className="segment">
      <button
        type="button"
        className="link"
        onClick={onPlay}
        aria-label={`Play ${formatClock(seg.start_ms)} to ${formatClock(seg.end_ms)}`}
      >
        ▶ {formatClock(seg.start_ms)}
      </button>
      {editing ? (
        <div className="seg-edit">
          <textarea
            aria-label={`Text from ${formatClock(seg.start_ms)}`}
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy || !draft.trim()}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className="seg-text">
          <Highlighted text={seg.text} />
          {canEdit && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setDraft(stripUncertain(seg.text));
                setEditing(true);
              }}
              aria-label={`Correct text from ${formatClock(seg.start_ms)}`}
            >
              Correct
            </button>
          )}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {edits.length > 0 && (
        <details className="history">
          <summary>
            Corrected {edits.length} time{edits.length > 1 ? 's' : ''}
          </summary>
          <p className="muted">Heard as: {seg.original_text}</p>
          <ol>
            {edits.map((e) => (
              <li key={e.version}>
                {new Date(e.edited_at).toLocaleString()}: was “{stripUncertain(e.previous_text)}”
              </li>
            ))}
          </ol>
        </details>
      )}
    </li>
  );
}
