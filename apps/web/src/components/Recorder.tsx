import { useEffect, useRef, useState } from 'react';

const pickType = () =>
  ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(
    (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t),
  ) ?? '';

const canRecord = () =>
  typeof window !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof MediaRecorder !== 'undefined';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** In-browser voice recording with playback and re-record. Never autoplays. */
export function Recorder({ onUse }: { onUse: (blob: Blob, mimeType: string) => void }) {
  const [state, setState] = useState<'idle' | 'recording' | 'recorded'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string>();
  const [clip, setClip] = useState<{ blob: Blob; url: string; type: string }>();
  const rec = useRef<MediaRecorder | null>(null);
  const tick = useRef<ReturnType<typeof setInterval>>(undefined);

  useEffect(
    () => () => {
      clearInterval(tick.current);
      rec.current?.stream.getTracks().forEach((t) => t.stop());
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );

  if (!canRecord()) {
    return (
      <p className="muted" role="note">
        Recording is not available in this browser
        {window.isSecureContext ? '' : ' over this connection'}. You can upload a voice note or type
        your memory instead.
      </p>
    );
  }

  async function start() {
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = pickType();
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (r.mimeType || type || 'audio/webm').split(';')[0]!;
        const blob = new Blob(chunks, { type: mime });
        setClip({ blob, url: URL.createObjectURL(blob), type: mime });
        setState('recorded');
      };
      rec.current = r;
      r.start(1000);
      setSeconds(0);
      tick.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      setState('recording');
    } catch {
      setError(
        'We could not use your microphone. Check that this site may use it, or upload a voice note instead.',
      );
    }
  }

  function stop() {
    clearInterval(tick.current);
    rec.current?.stop();
  }

  function again() {
    if (clip) URL.revokeObjectURL(clip.url);
    setClip(undefined);
    setState('idle');
  }

  return (
    <div className="recorder">
      {state === 'idle' && (
        <button type="button" onClick={start}>
          ● Record a voice note
        </button>
      )}
      {state === 'recording' && (
        <>
          <p role="status" aria-live="polite">
            Recording… {clock(seconds)}
          </p>
          <button type="button" className="primary" onClick={stop}>
            ■ Stop
          </button>
        </>
      )}
      {state === 'recorded' && clip && (
        <>
          <audio controls preload="metadata" src={clip.url} aria-label="Your recording" />
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                onUse(clip.blob, clip.type);
                again();
              }}
            >
              Use this recording
            </button>
            <button type="button" onClick={again}>
              Record again
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
