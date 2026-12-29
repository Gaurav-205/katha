import { useMemo, useState, type ChangeEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import {
  callImportSchema,
  MAX_TRANSCRIPT_CHARS,
  parseCallTranscript,
  type ParsedCall,
} from '@storybook/shared';
import { FormError } from '../components/FormError';
import { apiFetch, issuesToFields } from '../lib/api';
import { plural } from '../lib/labels';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable } from './BookHome';

interface Member {
  user_id: string;
  role: string;
  profiles: { display_name: string } | null;
}
interface Imported {
  imported: { userId: string; drafts: number }[];
  emailed: boolean;
}
const SKIP = 'skip';
const nameOf = (m: Member) => m.profiles?.display_name || 'No name yet';

function useCall(callId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['call-import', callId],
    enabled,
    // The transcript and the matching live on this screen only; do not reload under someone's hands.
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data: call, error } = await supabase
        .from('call_sessions')
        .select('id, project_id, status, version, projects(title)')
        .eq('id', callId)
        .maybeSingle();
      if (error) throw error;
      if (!call) return null;
      const members = await supabase
        .from('project_members')
        .select('user_id, role, profiles(display_name)')
        .eq('project_id', call.project_id)
        .is('revoked_at', null)
        .order('joined_at');
      if (members.error) throw members.error;
      return {
        id: call.id as string,
        pid: call.project_id as string,
        open: call.status === 'requested' || call.status === 'scheduled',
        version: call.version as number,
        title: (call.projects as unknown as { title: string } | null)?.title ?? 'A book',
        members: members.data as unknown as Member[],
      };
    },
  });
}

/** Staff: turn the call's transcript into private drafts, one set per person. */
export function CallImport() {
  const { callId = '' } = useParams();
  const profile = useProfile();
  const call = useCall(callId, !!profile.data?.is_staff);
  if (profile.isPending) return <p role="status">Loading…</p>;
  if (!profile.data?.is_staff) return <p>This page is for the Katha team.</p>;
  if (call.isPending) return <p role="status">Loading…</p>;
  if (call.isError) return <p role="alert">We could not load this call. Please reload.</p>;
  if (!call.data) return <NotAvailable />;
  return (
    <section aria-labelledby="import-title">
      <p>
        <Link to="/production/calls">← Group calls</Link>
      </p>
      <h1 id="import-title">Add the words from the call</h1>
      <p>
        {call.data.title}. Each person gets only their own words, as a private draft they check and
        submit. We do not keep the transcript.
      </p>
      <ImportForm call={call.data} />
    </section>
  );
}

function ImportForm({ call }: { call: NonNullable<ReturnType<typeof useCall>['data']> }) {
  const qc = useQueryClient();
  const [transcript, setTranscript] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Imported>();
  const parsed = useMemo(() => parseCallTranscript(transcript), [transcript]);

  /** Preselected only when exactly one member has exactly this name. Anything less is a person's call. */
  const answerFor = (speaker: string) => {
    if (answers[speaker] !== undefined) return answers[speaker];
    const same = call.members.filter((m) => nameOf(m).toLowerCase() === speaker.toLowerCase());
    return same.length === 1 ? same[0]!.user_id : '';
  };

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_TRANSCRIPT_CHARS * 3)
      return setErrors({ transcript: 'This file is too big to be one call.' });
    setErrors({});
    setTranscript(await file.text());
  }

  async function send() {
    setErrors({});
    const body = callImportSchema.safeParse({
      transcript,
      speakers: parsed.speakers.map((s) => {
        const a = answerFor(s.name);
        return { name: s.name, userId: a === SKIP ? null : a };
      }),
      consentConfirmed: consent,
      version: call.version,
    });
    const found = body.success ? {} : issuesToFields(body.error.issues);
    if (parsed.speakers.some((s) => !answerFor(s.name)))
      found.form = 'Choose who each speaker is, or leave them out.';
    if (!body.success || found.form) return setErrors(found);
    setBusy(true);
    try {
      const r = await apiFetch<Imported>(`/v1/projects/${call.pid}/calls/${call.id}/import`, {
        body: body.data,
      });
      setDone(r);
      setTranscript('');
      await qc.invalidateQueries({ queryKey: ['calls'] });
    } catch (e) {
      setErrors({
        form:
          e instanceof Error ? e.message : 'We could not import the transcript. Please try again.',
      });
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <div className="card" role="status">
        <h2>Drafts are ready</h2>
        <ul>
          {done.imported.map((d) => (
            <li key={d.userId}>
              {nameOf(call.members.find((m) => m.user_id === d.userId)!)}:{' '}
              {plural(d.drafts, 'draft')}
            </li>
          ))}
        </ul>
        <p>
          {done.emailed
            ? 'We emailed them.'
            : 'We could not email them. Please tell them their words are ready in the book.'}{' '}
          You cannot read the drafts. They appear in the book when each person submits.
        </p>
      </div>
    );
  if (!call.open) return <p>The words from this call are already in, or it was cancelled.</p>;

  return (
    <>
      <div className="field">
        <label htmlFor="transcript">Transcript</label>
        <p className="hint" id="transcript-hint">
          Lines like “Meera: We met in 2019”, or a .vtt or .srt file from Meet, Zoom or Teams.
        </p>
        <textarea
          id="transcript"
          rows={10}
          maxLength={MAX_TRANSCRIPT_CHARS}
          value={transcript}
          aria-invalid={!!errors.transcript}
          aria-describedby="transcript-hint transcript-error"
          onChange={(e) => setTranscript(e.target.value)}
        />
        <p className="error" id="transcript-error">
          {errors.transcript}
        </p>
      </div>
      <label className="button">
        Choose a file
        <input
          className="visually-hidden"
          type="file"
          accept=".txt,.vtt,.srt,text/plain,text/vtt"
          onChange={(e) => void onFile(e)}
        />
      </label>
      {transcript.trim() && (
        <Speakers
          parsed={parsed}
          members={call.members}
          answerFor={answerFor}
          onAnswer={(name, value) => setAnswers((a) => ({ ...a, [name]: value }))}
        />
      )}
      <CheckboxInput
        label="Everyone on this call agreed to be recorded"
        value={consent}
        onChange={setConsent}
        status={
          errors.consentConfirmed ? { type: 'error', message: errors.consentConfirmed } : undefined
        }
      />
      <FormError message={errors.form} />
      <Button
        label={busy ? 'Making drafts…' : 'Make the drafts'}
        variant="primary"
        isDisabled={busy || parsed.turns.length === 0}
        onClick={() => void send()}
      />
    </>
  );
}

function Speakers(props: {
  parsed: ParsedCall;
  members: Member[];
  answerFor: (name: string) => string;
  onAnswer: (name: string, value: string) => void;
}) {
  const { speakers, unnamed } = props.parsed;
  if (speakers.length === 0)
    return <p role="alert">We could not find any “Name: words” lines in this text.</p>;
  return (
    <>
      <h2>Who is who?</h2>
      <p className="muted">
        Someone missing from the list has not joined the book yet. Ask them to open their invitation
        first: a call can be added only once.
      </p>
      {speakers.map((s, i) => (
        <div className="field" key={s.name}>
          <label htmlFor={`speaker-${i}`}>
            {s.name} ({plural(s.words, 'word')})
          </label>
          <select
            id={`speaker-${i}`}
            value={props.answerFor(s.name)}
            onChange={(e) => props.onAnswer(s.name, e.target.value)}
          >
            <option value="">Choose…</option>
            {props.members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {nameOf(m)} ({m.role})
              </option>
            ))}
            <option value={SKIP}>Leave their words out</option>
          </select>
        </div>
      ))}
      {unnamed.length > 0 && (
        <details className="card">
          <summary>{plural(unnamed.length, 'line')} with no name will be left out</summary>
          <ul>
            {unnamed.slice(0, 50).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
