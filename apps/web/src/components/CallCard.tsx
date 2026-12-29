import { Button } from '@astryxdesign/core/Button';
import { useQuery } from '@tanstack/react-query';
import type { CallStatus } from '@storybook/shared';
import { formatDateTime } from '../lib/labels';
import { supabase } from '../lib/supabase';

/** The group call, for everyone in the book: when it is, the link, and that it is recorded. */
export function CallCard({ pid }: { pid: string }) {
  const call = useQuery({
    queryKey: ['call', pid],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('call_sessions')
        .select('id, status, preferred_times, scheduled_at, meeting_url')
        .eq('project_id', pid)
        .in('status', ['requested', 'scheduled'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as {
        status: CallStatus;
        preferred_times: string;
        scheduled_at: string | null;
        meeting_url: string | null;
      } | null;
    },
  });
  if (!call.data) return null;
  const { status, preferred_times, scheduled_at, meeting_url } = call.data;
  return (
    <div className="card" role="region" aria-label="Your group call">
      <h2>Your group call</h2>
      {status === 'scheduled' && meeting_url ? (
        <>
          <p>
            <strong>{formatDateTime(scheduled_at)}</strong>
          </p>
          <p>
            This call will be recorded so we can write down what each of you says. You check your
            own words before they go in the book. If you do not want to be recorded, do not join:
            you can add your memories here instead.
          </p>
          <Button
            label="Join the call"
            variant="primary"
            href={meeting_url}
            target="_blank"
            rel="noopener noreferrer"
          />
        </>
      ) : (
        <p>We are finding a time. You asked for: {preferred_times}</p>
      )}
    </div>
  );
}
