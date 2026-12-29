import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatClock } from '@storybook/shared';
import { apiFetch } from '../lib/api';
import { supabase } from '../lib/supabase';

interface Track {
  id: string;
  version: number;
  status: string;
  sha256: string | null;
  duration_ms: number | null;
  loudness_lufs: number | null;
  source_asset_id: string;
  source_start_ms: number;
  source_end_ms: number;
  processed_asset_id: string | null;
  assets: { uploaded_by: string; profiles: { display_name: string } | null } | null;
}
interface Recording {
  id: string;
  duration_ms: number | null;
  segments: { start_ms: number; end_ms: number; text: string }[];
}

const STATUS: Record<string, string> = {
  candidate: 'chosen',
  processing: 'being prepared…',
  ready: 'waiting for the speaker',
  approved: 'approved by the speaker',
  rejected: 'the speaker said no',
};

function useAudio(pid: string, eid: string) {
  return useQuery({
    queryKey: ['tracks', eid],
    refetchInterval: (q) =>
      q.state.data?.tracks.some((t) => t.status === 'processing') ? 2000 : false,
    queryFn: async () => {
      const [tracks, recs] = await Promise.all([
        supabase
          .from('audio_tracks')
          .select(
            'id, version, status, sha256, duration_ms, loudness_lufs, source_asset_id, source_start_ms, source_end_ms, processed_asset_id, assets:source_asset_id(uploaded_by, profiles:uploaded_by(display_name))',
          )
          .eq('episode_id', eid)
          .order('created_at'),
        supabase
          .from('assets')
          .select('id, duration_ms, transcripts(transcript_segments(start_ms, end_ms, text))')
          .eq('project_id', pid)
          .eq('kind', 'audio')
          .is('derived_from', null)
          .eq('status', 'ingested'),
      ]);
      type R = {
        id: string;
        duration_ms: number | null;
        transcripts: { transcript_segments: Recording['segments'] }[];
      };
      return {
        tracks: (tracks.data ?? []) as unknown as Track[],
        recordings: ((recs.data ?? []) as unknown as R[]).map((r) => ({
          id: r.id,
          duration_ms: r.duration_ms,
          segments: (r.transcripts[0]?.transcript_segments ?? []).sort(
            (a, b) => a.start_ms - b.start_ms,
          ),
        })),
      };
    },
  });
}

function Player({ pid, assetId, label }: { pid: string; assetId: string; label: string }) {
  const url = useQuery({
    queryKey: ['asset-url', assetId],
    queryFn: () => apiFetch<{ original: string }>(`/v1/projects/${pid}/assets/${assetId}/url`),
    staleTime: 4 * 60_000,
  });
  return url.data ? (
    <audio controls preload="none" src={url.data.original} aria-label={label} />
  ) : (
    <span className="muted">Loading…</span>
  );
}

/** Screen 6 (on the chapter page): choose clips, compare cleanup with the original, and the speaker approves their own voice. */
export function AudioTracks({
  pid,
  eid,
  editor,
  me,
}: {
  pid: string;
  eid: string;
  editor: boolean;
  me: string;
}) {
  const data = useAudio(pid, eid);
  const qc = useQueryClient();
  const [rec, setRec] = useState('');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [noise, setNoise] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [trims, setTrims] = useState<Record<string, { s: string; e: string }>>({});
  if (!data.data) return null;
  const { tracks, recordings } = data.data;
  const chosen = recordings.find((r) => r.id === rec);
  const refresh = () => qc.invalidateQueries({ queryKey: ['tracks', eid] });
  const call = (fn: () => Promise<unknown>, done: string) =>
    fn().then(
      () => {
        setMsg(done);
        return refresh();
      },
      (e: unknown) =>
        setMsg(e instanceof Error ? e.message : 'We could not update the audio. Please try again.'),
    );

  return (
    <div className="card" aria-labelledby="audio-title">
      <h2 id="audio-title">Audio for this chapter</h2>
      {tracks.length === 0 && <p className="muted">No clip chosen yet.</p>}
      <ul className="media-list">
        {tracks.map((t) => {
          const speaker = t.assets?.uploaded_by === me;
          const trim = trims[t.id] ?? {
            s: String(t.source_start_ms / 1000),
            e: String(t.source_end_ms / 1000),
          };
          return (
            <li key={t.id} className="media" data-testid="track">
              <span className="badge">{STATUS[t.status] ?? t.status}</span>
              <span className="muted">
                {t.assets?.profiles?.display_name ?? 'Someone'}, {formatClock(t.source_start_ms)}–
                {formatClock(t.source_end_ms)}
                {t.duration_ms ? `, ${(t.duration_ms / 1000).toFixed(1)} s` : ''}
                {t.loudness_lufs !== null ? `, ${Number(t.loudness_lufs).toFixed(1)} LUFS` : ''}
              </span>
              {t.processed_asset_id && (
                <Player pid={pid} assetId={t.processed_asset_id} label="Book track" />
              )}
              <details>
                <summary>Compare with the original recording</summary>
                <Player pid={pid} assetId={t.source_asset_id} label="Original recording" />
              </details>
              {speaker && t.sha256 && ['ready', 'approved', 'rejected'].includes(t.status) && (
                <div className="row wrap">
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      call(
                        () =>
                          apiFetch(`/v1/projects/${pid}/audio-tracks/${t.id}/approve`, {
                            body: { version: t.version, sha256: t.sha256 },
                          }),
                        'Thank you. Your voice is approved for this chapter.',
                      )
                    }
                  >
                    Approve my voice
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        () =>
                          apiFetch(`/v1/projects/${pid}/audio-tracks/${t.id}/reject`, {
                            body: { version: t.version, sha256: t.sha256 },
                          }),
                        'Noted. The editor will choose something else.',
                      )
                    }
                  >
                    Not this clip
                  </button>
                </div>
              )}
              {editor && (
                <div className="row wrap">
                  <input
                    aria-label="Start (seconds)"
                    inputMode="decimal"
                    value={trim.s}
                    onChange={(e) => setTrims({ ...trims, [t.id]: { ...trim, s: e.target.value } })}
                  />
                  <input
                    aria-label="End (seconds)"
                    inputMode="decimal"
                    value={trim.e}
                    onChange={(e) => setTrims({ ...trims, [t.id]: { ...trim, e: e.target.value } })}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        () =>
                          apiFetch(`/v1/projects/${pid}/audio-tracks/${t.id}`, {
                            method: 'PATCH',
                            body: {
                              startMs: Math.round(Number(trim.s) * 1000),
                              endMs: Math.round(Number(trim.e) * 1000),
                              version: t.version,
                            },
                          }),
                        'New trim saved. The speaker needs to approve again.',
                      )
                    }
                  >
                    Save trim
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {editor && (
        <fieldset className="card">
          <legend>Add a clip</legend>
          <select
            aria-label="Recording"
            value={rec}
            onChange={(e) => {
              setRec(e.target.value);
              setFrom(0);
              setTo(0);
            }}
          >
            <option value="">Choose a recording…</option>
            {recordings.map((r, i) => (
              <option key={r.id} value={r.id}>
                Recording {i + 1}
                {r.duration_ms ? ` (${formatClock(r.duration_ms)})` : ''}
              </option>
            ))}
          </select>
          {chosen && chosen.segments.length > 0 && (
            <>
              <select
                aria-label="From"
                value={from}
                onChange={(e) => setFrom(Number(e.target.value))}
              >
                {chosen.segments.map((s, i) => (
                  <option key={i} value={i}>
                    {formatClock(s.start_ms)} {s.text.slice(0, 40)}
                  </option>
                ))}
              </select>
              <select aria-label="To" value={to} onChange={(e) => setTo(Number(e.target.value))}>
                {chosen.segments.map((s, i) => (
                  <option key={i} value={i}>
                    {formatClock(s.end_ms)} {s.text.slice(0, 40)}
                  </option>
                ))}
              </select>
            </>
          )}
          <div className="check">
            <input
              id="noise"
              type="checkbox"
              checked={noise}
              onChange={(e) => setNoise(e.target.checked)}
            />
            <label htmlFor="noise">Gentle noise reduction</label>
          </div>
          <button
            type="button"
            disabled={!chosen?.segments.length || to < from}
            onClick={() =>
              call(
                () =>
                  apiFetch(`/v1/projects/${pid}/audio-tracks`, {
                    body: {
                      episodeId: eid,
                      sourceAssetId: rec,
                      startMs: chosen!.segments[from]!.start_ms,
                      endMs: chosen!.segments[to]!.end_ms,
                      noiseReduction: noise,
                    },
                  }),
                'Clip added. Preparing the track…',
              )
            }
          >
            Add clip
          </button>
        </fieldset>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
