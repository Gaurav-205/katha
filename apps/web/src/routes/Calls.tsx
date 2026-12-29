import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CALL_REPLY_HOURS, callScheduleSchema, type CallStatus } from '@storybook/shared';
import { Field } from '../components/Field';
import { FormError } from '../components/FormError';
import { apiFetch, ApiRequestError, issuesToFields } from '../lib/api';
import { formatDateTime } from '../lib/labels';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';

export interface CallRow {
  id: string;
  project_id: string;
  status: CallStatus;
  preferred_times: string;
  time_zone: string;
  scheduled_at: string | null;
  meeting_url: string | null;
  version: number;
  created_at: string;
  projects: { title: string; style_interest: string; delete_after: string | null } | null;
  profiles: { display_name: string } | null;
}

/** Staff: requested calls, oldest first, and the calls already arranged. */
export function Calls() {
  const profile = useProfile();
  const calls = useQuery({
    queryKey: ['calls'],
    enabled: !!profile.data?.is_staff,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('call_sessions')
        .select(
          'id, project_id, status, preferred_times, time_zone, scheduled_at, meeting_url, version, created_at, projects(title, style_interest, delete_after), profiles!call_sessions_requested_by_fkey(display_name)',
        )
        .in('status', ['requested', 'scheduled'])
        .order('created_at');
      if (error) throw error;
      return (data as unknown as CallRow[]).filter((c) => !c.projects?.delete_after);
    },
  });
  if (profile.isPending) return <p role="status">Loading…</p>;
  if (!profile.data?.is_staff) return <p>This page is for the Katha team.</p>;
  if (calls.isError) return <p role="alert">We could not load the calls. Please reload.</p>;
  const waiting = calls.data?.filter((c) => c.status === 'requested') ?? [];
  const planned = calls.data?.filter((c) => c.status === 'scheduled') ?? [];
  return (
    <section aria-labelledby="calls-title">
      <p>
        <Link to="/production">← Production</Link>
      </p>
      <h1 id="calls-title">Group calls</h1>
      <h2>Waiting for a time</h2>
      {calls.data && waiting.length === 0 && <p>No one is waiting.</p>}
      {waiting.map((c) => (
        <Call key={c.id} call={c} />
      ))}
      <h2>Arranged</h2>
      {calls.data && planned.length === 0 && <p>No calls are planned.</p>}
      {planned.map((c) => (
        <Call key={c.id} call={c} />
      ))}
    </section>
  );
}

/** "2027-01-05T20:00" in this browser's time zone, for the date picker. */
function toPicker(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function Call({ call: c }: { call: CallRow }) {
  const qc = useQueryClient();
  const [at, setAt] = useState(toPicker(c.scheduled_at));
  const [url, setUrl] = useState(c.meeting_url ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const late =
    c.status === 'requested' &&
    Date.now() - Date.parse(c.created_at) > CALL_REPLY_HOURS * 3_600_000;
  const title = c.projects?.title ?? 'A book';
  const chosen = at ? new Date(at).toISOString() : '';

  async function send(action: 'schedule' | 'cancel', body: object) {
    setErrors({});
    setBusy(true);
    try {
      const r = await apiFetch<{ emailed: boolean }>(
        `/v1/projects/${c.project_id}/calls/${c.id}/${action}`,
        { body },
      );
      if (!r.emailed) alert('Saved, but we could not email the group. Please tell them yourself.');
      await qc.invalidateQueries({ queryKey: ['calls'] });
    } catch (e) {
      setErrors({
        form:
          e instanceof ApiRequestError
            ? e.message
            : 'We could not save the call. Please try again.',
      });
    } finally {
      setBusy(false);
    }
  }
  function save() {
    const parsed = callScheduleSchema.safeParse({
      scheduledAt: chosen,
      meetingUrl: url,
      version: c.version,
    });
    if (!parsed.success) return setErrors(issuesToFields(parsed.error.issues));
    void send('schedule', parsed.data);
  }

  return (
    <article className="card" aria-label={title}>
      <h3>
        {title} {late && <Badge variant="error" label="over 24 hours" />}
      </h3>
      <p>
        {c.profiles?.display_name || 'Someone'} asked on {formatDateTime(c.created_at)}: “
        {c.preferred_times}” ({c.time_zone}). Would like: {c.projects?.style_interest}.
      </p>
      <Field
        label="Date and time (your time zone)"
        type="datetime-local"
        value={at}
        onChange={(e) => setAt(e.target.value)}
        error={errors.scheduledAt}
      />
      {chosen && <p className="hint">For the group: {formatDateTime(chosen, c.time_zone)}</p>}
      <Field
        label="Meeting link"
        type="url"
        inputMode="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        error={errors.meetingUrl}
        hint="Google Meet, Zoom or Teams."
      />
      <FormError message={errors.form} />
      <div className="row wrap">
        <Button
          label={c.status === 'scheduled' ? 'Change the call' : 'Set the call'}
          variant="primary"
          isDisabled={busy}
          onClick={save}
        />
        {c.status === 'scheduled' && (
          <Button label="Add the transcript" href={`/production/calls/${c.id}/import`} />
        )}
        <Button
          label="Cancel this call"
          variant="ghost"
          isDisabled={busy}
          onClick={() => {
            if (confirm(`Cancel the call for ${title}?`))
              void send('cancel', { version: c.version });
          }}
        />
      </div>
    </article>
  );
}
