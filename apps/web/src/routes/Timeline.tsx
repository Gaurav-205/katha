import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ClaimCard, type Claim } from '../components/ClaimCard';
import { apiFetch } from '../lib/api';
import { useProfile, useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface Question {
  id: string;
  text: string;
  asked_to: string;
  status: string;
  answer: string | null;
}

function useTimeline(pid: string, poll: boolean) {
  return useQuery({
    queryKey: ['timeline', pid],
    refetchInterval: poll ? 3000 : false,
    queryFn: async () => {
      const [claims, people, questions, suggestions] = await Promise.all([
        supabase
          .from('claims')
          .select(
            'id, statement, type, status, date_text, date_start, date_precision, location, resolution, resolution_note, version, claim_people(person_id), claim_sources(id, excerpt, account)',
          )
          .eq('project_id', pid)
          .order('date_start', { ascending: true, nullsFirst: false })
          .order('created_at'),
        supabase.from('people').select('id, display_name').eq('project_id', pid),
        supabase
          .from('questions')
          .select('id, text, asked_to, status, answer')
          .eq('project_id', pid)
          .order('created_at'),
        supabase
          .from('person_suggestions')
          .select('id, name, context, status')
          .eq('project_id', pid)
          .eq('status', 'pending'),
      ]);
      if (claims.error) throw claims.error;
      return {
        claims: claims.data as unknown as Claim[],
        names: new Map((people.data ?? []).map((p) => [p.id as string, p.display_name as string])),
        questions: (questions.data ?? []) as Question[],
        suggestions: (suggestions.data ?? []) as { id: string; name: string; context: string }[],
      };
    },
  });
}

const yearOf = (c: Claim) => c.date_start?.slice(0, 4) ?? 'When exactly is not known';

/** Screen 4: Timeline and questions. Contributors answer their questions first; editors approve, resolve, merge. */
export function Timeline() {
  const { pid = '' } = useParams();
  const { session } = useSession();
  const profile = useProfile();
  const book = useBook(pid);
  const [pollUntil, setPollUntil] = useState(0);
  const data = useTimeline(pid, Date.now() < pollUntil);
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string>();
  if (book.isPending || data.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  if (data.isError) return <p role="alert">We could not load the timeline. Please reload.</p>;

  const editor = book.data.role === 'editor' || !!profile.data?.is_staff;
  const manager = editor || book.data.role === 'organiser';
  const refresh = () => qc.invalidateQueries({ queryKey: ['timeline', pid] });
  const mine = data.data.questions.filter(
    (q) => q.asked_to === session?.user.id && q.status === 'open',
  );
  const visible = data.data.claims.filter((c) => c.status !== 'excluded');
  const groups = new Map<string, Claim[]>();
  for (const c of visible) groups.set(yearOf(c), [...(groups.get(yearOf(c)) ?? []), c]);

  async function extract() {
    setNotice(undefined);
    try {
      const r = await apiFetch<{ jobs: unknown[] }>(`/v1/projects/${pid}/extract`, { body: {} });
      setNotice(
        r.jobs.length
          ? `Reading ${r.jobs.length} submitted memor${r.jobs.length === 1 ? 'y' : 'ies'}…`
          : 'No submitted memories yet.',
      );
      setPollUntil(Date.now() + 60_000);
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : 'We could not start reading the memories. Please try again.',
      );
    }
  }

  return (
    <section aria-labelledby="tl-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="tl-title">Timeline</h1>

      {mine.length > 0 && (
        <>
          <h2>Questions for you</h2>
          <ul className="cards">
            {mine.map((q) => (
              <QuestionItem key={q.id} pid={pid} q={q} onDone={refresh} />
            ))}
          </ul>
        </>
      )}

      {manager && (
        <div className="row wrap">
          <button type="button" className="primary" onClick={extract}>
            Find facts in submitted memories
          </button>
          {notice && <p role="status">{notice}</p>}
        </div>
      )}

      {editor && data.data.suggestions.length > 0 && (
        <>
          <h2>People mentioned who are not listed yet</h2>
          <ul className="cards">
            {data.data.suggestions.map((s) => (
              <li key={s.id}>
                <span>
                  {s.name} {s.context && <span className="muted">({s.context})</span>}
                </span>
                <span className="row">
                  <button
                    type="button"
                    onClick={() =>
                      apiFetch(`/v1/projects/${pid}/person-suggestions/${s.id}/accept`, {
                        body: {},
                      }).then(refresh)
                    }
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      apiFetch(`/v1/projects/${pid}/person-suggestions/${s.id}/ignore`, {
                        body: {},
                      }).then(refresh)
                    }
                  >
                    Ignore
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {visible.length === 0 && (
        <p>No facts yet. They appear after the submitted memories are read.</p>
      )}
      {[...groups].map(([year, claims]) => (
        <div key={year}>
          <h2>{year}</h2>
          <ol className="claims">
            {claims.map((c) => (
              <ClaimCard
                key={c.id}
                pid={pid}
                claim={c}
                names={data.data.names}
                editor={editor}
                others={visible.filter(
                  (o) =>
                    o.id !== c.id &&
                    o.claim_people.some((p) =>
                      c.claim_people.some((q) => q.person_id === p.person_id),
                    ),
                )}
                onChange={refresh}
              />
            ))}
          </ol>
        </div>
      ))}
      {editor && data.data.questions.some((q) => q.status === 'answered') && (
        <>
          <h2>Answers</h2>
          <ul className="cards">
            {data.data.questions
              .filter((q) => q.status === 'answered')
              .map((q) => (
                <li key={q.id}>
                  <span>{q.text}</span>
                  <span className="muted">“{q.answer}”</span>
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}

function QuestionItem({ pid, q, onDone }: { pid: string; q: Question; onDone: () => void }) {
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string>();
  return (
    <li className="question">
      <p>{q.text}</p>
      <textarea
        aria-label="Your answer"
        rows={2}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <button
        type="button"
        className="primary"
        disabled={!answer.trim()}
        onClick={() =>
          apiFetch(`/v1/projects/${pid}/questions/${q.id}/answer`, { body: { answer } })
            .then(onDone)
            .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not send.'))
        }
      >
        Answer
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
