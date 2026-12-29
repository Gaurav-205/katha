import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { CheckIssue, Passage } from '@storybook/shared';
import { AudioTracks } from '../components/AudioTracks';
import { apiFetch, ApiRequestError } from '../lib/api';
import { useProfile, useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface Revision {
  id: string;
  version: number;
  status: string;
  title: string;
  passages: Passage[];
  check_results: { issues: CheckIssue[]; highCount: number; modelChecked: boolean } | null;
  created_at: string;
}
interface Fact {
  id: string;
  statement: string;
  type: string;
  mine: boolean;
}

function useChapter(pid: string, eid: string, me: string, poll: boolean) {
  return useQuery({
    queryKey: ['chapter', eid],
    // Poll while a draft is being written or a check is running.
    refetchInterval: (q) =>
      poll || (q.state.data?.latest && !q.state.data.latest.check_results?.modelChecked)
        ? 2000
        : false,
    queryFn: async () => {
      const [ep, revs, items, myPeople] = await Promise.all([
        supabase.from('episodes').select('id, position, title').eq('id', eid).maybeSingle(),
        supabase
          .from('chapter_revisions')
          .select('id, version, status, title, passages, check_results, created_at')
          .eq('episode_id', eid)
          .order('version', { ascending: false }),
        supabase
          .from('episode_items')
          .select(
            'item_id, claims!inner(id, statement, type, claim_people(person_id), contributions:origin_contribution_id(author_id))',
          )
          .eq('episode_id', eid)
          .eq('item_type', 'claim'),
        supabase.from('people').select('id').eq('project_id', pid).eq('linked_user_id', me),
      ]);
      const mineIds = new Set((myPeople.data ?? []).map((p) => p.id as string));
      type Row = {
        claims: {
          id: string;
          statement: string;
          type: string;
          claim_people: { person_id: string }[];
          contributions: { author_id: string } | null;
        };
      };
      const facts = new Map<string, Fact>(
        ((items.data ?? []) as unknown as Row[]).map(({ claims: c }) => [
          c.id,
          {
            id: c.id,
            statement: c.statement,
            type: c.type,
            mine:
              c.claim_people.some((p) => mineIds.has(p.person_id)) ||
              (c.type === 'quote' && c.contributions?.author_id === me),
          },
        ]),
      );
      const revisions = (revs.data ?? []) as Revision[];
      const reviews = revisions[0]
        ? ((
            await supabase
              .from('reviews')
              .select(
                'id, reviewer_id, decision, reason, sensitive, stale, resolved_at, target_version',
              )
              .eq('target_id', revisions[0].id)
          ).data ?? [])
        : [];
      const comments = revisions[0]
        ? ((
            await supabase
              .from('comments')
              .select('id, body, created_at')
              .eq('target_id', revisions[0].id)
              .order('created_at')
          ).data ?? [])
        : [];
      return {
        episode: ep.data as { id: string; position: number; title: string } | null,
        latest: revisions[0] ?? null,
        revisions,
        facts,
        reviews,
        comments,
      };
    },
  });
}

/** Screen 5: review a chapter. Editors draft, edit and move it through review; contributors approve or object. */
export function Chapter() {
  const { pid = '', eid = '' } = useParams();
  const { session } = useSession();
  const profile = useProfile();
  const book = useBook(pid);
  const me = session?.user.id ?? '';
  const [pollUntil, setPollUntil] = useState(0);
  const data = useChapter(pid, eid, me, Date.now() < pollUntil);
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Passage[] | null>(null);
  const [conflict, setConflict] = useState<Passage[] | null>(null);
  const [msg, setMsg] = useState<string>();
  const [reason, setReason] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const [comment, setComment] = useState('');
  if (book.isPending || data.isPending) return <p role="status">Loading…</p>;
  if (!book.data || !data.data?.episode) return <NotAvailable />;

  const { episode, latest, revisions, facts, reviews, comments } = data.data;
  const editor = book.data.role === 'editor' || !!profile.data?.is_staff;
  const refresh = () => qc.invalidateQueries({ queryKey: ['chapter', eid] });
  const issuesFor = (id: string) =>
    latest?.check_results?.issues.filter((i) => i.passageId === id) ?? [];
  const myReview = reviews.find((r) => r.reviewer_id === me && !r.stale);

  async function call(fn: () => Promise<unknown>, done?: string) {
    setMsg(undefined);
    try {
      await fn();
      if (done) setMsg(done);
      await refresh();
    } catch (e) {
      if (
        e instanceof ApiRequestError &&
        e.status === 409 &&
        (e.details as { current?: { passages: Passage[] } })?.current
      ) {
        setConflict((e.details as { current: { passages: Passage[] } }).current.passages);
      }
      setMsg(e instanceof Error ? e.message : 'We could not save the chapter. Please try again.');
    }
  }
  const save = (passages: Passage[], base: number) =>
    call(async () => {
      await apiFetch(`/v1/projects/${pid}/chapters/${eid}/revisions`, {
        body: { baseVersion: base, title: latest?.title ?? episode.title, passages },
      });
      setEdit(null);
      setConflict(null);
    }, 'Saved as a new version. The check runs again.');

  return (
    <section aria-labelledby="ch-title">
      <p>
        <Link to={`/books/${pid}/outline`}>← Outline</Link>
      </p>
      <h1 id="ch-title">
        Chapter {episode.position}: {latest?.title ?? episode.title}
      </h1>
      {latest ? (
        <p className="muted" data-testid="chapter-status">
          Version {latest.version}, {latest.status.replace('_', ' ')}
          {latest.check_results &&
            (latest.check_results.modelChecked
              ? `. Check: ${latest.check_results.highCount} serious issue${latest.check_results.highCount === 1 ? '' : 's'}`
              : '. Checking…')}
        </p>
      ) : (
        <p>Not drafted yet.</p>
      )}
      {msg && <p role="status">{msg}</p>}

      {editor && !edit && (
        <div className="row wrap">
          <button
            type="button"
            onClick={() =>
              call(async () => {
                setPollUntil(Date.now() + 60_000);
                await apiFetch(
                  `/v1/projects/${pid}/chapters/${eid}/draft${latest ? '?fresh=1' : ''}`,
                  {
                    body: {},
                  },
                );
              }, 'Drafting… (uses one credit)')
            }
          >
            {latest ? 'Draft again' : 'Draft this chapter'}
          </button>
          {latest && (
            <button type="button" onClick={() => setEdit(latest.passages)}>
              Edit
            </button>
          )}
          {latest?.status === 'draft' && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                call(
                  () =>
                    apiFetch(`/v1/projects/${pid}/chapters/${eid}/revisions/${latest.id}/status`, {
                      body: { to: 'in_review', version: latest.version },
                    }),
                  'Sent for review.',
                )
              }
            >
              Send for review
            </button>
          )}
          {latest?.status === 'in_review' && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                call(
                  () =>
                    apiFetch(`/v1/projects/${pid}/chapters/${eid}/revisions/${latest.id}/status`, {
                      body: { to: 'approved', version: latest.version },
                    }),
                  'Chapter approved.',
                )
              }
            >
              Approve chapter
            </button>
          )}
        </div>
      )}

      {conflict && edit && (
        <div className="card" role="alert">
          <h2>Someone else saved first</h2>
          <div className="accounts">
            <div>
              <strong>Their version</strong>
              {conflict.map((p) => (
                <p key={p.id}>{p.text}</p>
              ))}
            </div>
            <div>
              <strong>Your edit</strong>
              {edit.map((p) => (
                <p key={p.id}>{p.text}</p>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setEdit(conflict);
              setConflict(null);
              void refresh();
            }}
          >
            Start from their version
          </button>
        </div>
      )}

      <ol className="passages">
        {(edit ?? latest?.passages ?? []).map((p, i) => {
          const linked = p.claimIds.map((id) => facts.get(id)).filter((f): f is Fact => !!f);
          const aboutMe = linked.some((f) => f.mine);
          const issues = edit ? [] : issuesFor(p.id);
          return (
            <li
              key={p.id}
              className={`passage${aboutMe ? ' about-me' : ''}${issues.some((x) => x.severity === 'high') ? ' flagged' : ''}`}
            >
              {aboutMe && (
                <span className="badge">
                  About you
                  {linked.some((f) => f.type === 'quote') ? ', with words credited to you' : ''}
                </span>
              )}
              {edit ? (
                <textarea
                  aria-label={`Passage ${i + 1}`}
                  rows={3}
                  value={p.text}
                  onChange={(e) =>
                    setEdit(edit.map((x) => (x.id === p.id ? { ...x, text: e.target.value } : x)))
                  }
                />
              ) : (
                <p>{p.text}</p>
              )}
              {issues.map((x, j) => (
                <p key={j} className={x.severity === 'high' ? 'error' : 'muted'}>
                  Check ({x.severity}): {x.unsupported}
                </p>
              ))}
              <details>
                <summary>Sources ({linked.length})</summary>
                <ul>
                  {linked.map((f) => (
                    <li key={f.id}>{f.statement}</li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ol>
      {edit && (
        <div className="row">
          <button
            type="button"
            className="primary"
            onClick={() => save(edit, latest?.version ?? 0)}
          >
            Save as a new version
          </button>
          <button
            type="button"
            onClick={() => {
              setEdit(null);
              setConflict(null);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {latest?.status === 'in_review' && !editor && (
        <div className="card">
          <h2>Your review</h2>
          {myReview && (
            <p className="muted">
              You {myReview.decision === 'approved' ? 'approved this version' : 'objected'}.
            </p>
          )}
          <button
            type="button"
            className="primary"
            onClick={() =>
              call(
                () =>
                  apiFetch(`/v1/projects/${pid}/reviews`, {
                    body: {
                      targetType: 'chapter_revision',
                      targetId: latest.id,
                      targetVersion: latest.version,
                      decision: 'approved',
                    },
                  }),
                'Thank you. You approved this chapter.',
              )
            }
          >
            Approve
          </button>
          <label htmlFor="obj-reason">Or tell the editor what is wrong</label>
          <textarea
            id="obj-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="check">
            <input
              id="obj-sensitive"
              type="checkbox"
              checked={sensitive}
              onChange={(e) => setSensitive(e.target.checked)}
            />
            <label htmlFor="obj-sensitive">
              This is sensitive: do not print it until it is fixed
            </label>
          </div>
          <button
            type="button"
            disabled={!reason.trim()}
            onClick={() =>
              call(
                () =>
                  apiFetch(`/v1/projects/${pid}/reviews`, {
                    body: {
                      targetType: 'chapter_revision',
                      targetId: latest.id,
                      targetVersion: latest.version,
                      decision: 'objected',
                      reason,
                      sensitive,
                    },
                  }),
                'Your objection was sent to the editor.',
              )
            }
          >
            Object
          </button>
        </div>
      )}

      {editor && reviews.some((r) => !r.stale) && (
        <div className="card">
          <h2>Reviews</h2>
          <ul>
            {reviews
              .filter((r) => !r.stale)
              .map((r) => (
                <li key={r.id}>
                  {r.decision === 'approved'
                    ? 'Approved'
                    : `Objection${r.sensitive ? ' (sensitive)' : ''}: ${r.reason}`}
                  {r.decision === 'objected' && !r.resolved_at && (
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        call(
                          () =>
                            apiFetch(`/v1/projects/${pid}/reviews/${r.id}/resolve`, { body: {} }),
                          'Marked as resolved.',
                        )
                      }
                    >
                      Mark resolved
                    </button>
                  )}
                  {r.resolved_at && <span className="muted"> (resolved)</span>}
                </li>
              ))}
          </ul>
        </div>
      )}

      {latest && (
        <div className="card">
          <h2>Comments</h2>
          <ul>
            {comments.map((c) => (
              <li key={c.id}>{c.body}</li>
            ))}
          </ul>
          <textarea
            aria-label="Add a comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <button
            type="button"
            disabled={!comment.trim()}
            onClick={() =>
              call(async () => {
                await apiFetch(`/v1/projects/${pid}/comments`, {
                  body: { targetType: 'chapter_revision', targetId: latest.id, body: comment },
                });
                setComment('');
              })
            }
          >
            Comment
          </button>
        </div>
      )}
      <AudioTracks pid={pid} eid={eid} editor={editor} me={me} />
      {revisions.length > 1 && (
        <details className="card">
          <summary>Version history ({revisions.length})</summary>
          <ul>
            {revisions.map((r) => (
              <li key={r.id}>
                Version {r.version}, {r.status.replace('_', ' ')},{' '}
                {new Date(r.created_at).toLocaleString()}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
