import { useState, type FormEvent } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { FormError } from '../components/FormError';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { invitationCreateSchema, personCreateSchema } from '@storybook/shared';
import { Field } from '../components/Field';
import { apiFetch, ApiRequestError, issuesToFields } from '../lib/api';
import { formatDate, statusLabel } from '../lib/labels';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface Invitation {
  id: string;
  email: string;
  role: string;
  expires_at: string;
  claimed_at: string | null;
  revoked_at: string | null;
  resend_count: number;
}
interface Member {
  user_id: string;
  role: string;
  profiles: { display_name: string } | null;
}

function usePeopleData(pid: string) {
  return useQuery({
    queryKey: ['people', pid],
    queryFn: async () => {
      const [inv, mem, sub, ppl] = await Promise.all([
        supabase
          .from('invitations')
          .select('id, email, role, expires_at, claimed_at, revoked_at, resend_count')
          .eq('project_id', pid)
          .order('created_at'),
        supabase
          .from('project_members')
          .select('user_id, role, profiles(display_name)')
          .eq('project_id', pid)
          .is('revoked_at', null)
          .order('joined_at'),
        supabase
          .from('contributions')
          .select('author_id')
          .eq('project_id', pid)
          .eq('visibility', 'submitted'),
        supabase
          .from('people')
          .select('id, display_name, relationship_context')
          .eq('project_id', pid)
          .order('created_at'),
      ]);
      const err = inv.error ?? mem.error ?? sub.error ?? ppl.error;
      if (err) throw err;
      return {
        invitations: inv.data as Invitation[],
        members: mem.data as unknown as Member[],
        submitted: new Set((sub.data ?? []).map((r) => r.author_id as string)),
        people: ppl.data as { id: string; display_name: string; relationship_context: string }[],
      };
    },
  });
}

const inviteState = (i: Invitation) =>
  i.revoked_at
    ? 'withdrawn'
    : i.claimed_at
      ? 'joined'
      : new Date(i.expires_at) < new Date()
        ? 'expired'
        : 'invited';

/** Screen 2: People and invitations (organiser). Reads via RLS; writes via the API. */
export function People() {
  const { pid = '' } = useParams();
  const { session } = useSession();
  const book = useBook(pid);
  const data = usePeopleData(pid);
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [inviteError, setInviteError] = useState<string>();
  const [link, setLink] = useState<{ email: string; url: string; emailed: boolean }>();
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (book.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  const canManage = book.data.role === 'organiser';
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['people', pid] }),
      qc.invalidateQueries({ queryKey: ['book', pid] }),
    ]);

  async function act(fn: () => Promise<void>) {
    setNotice(undefined);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'We could not save that. Please try again.');
    }
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    const parsed = invitationCreateSchema.safeParse({ email });
    if (!parsed.success) return setInviteError(parsed.error.issues[0]?.message);
    setInviteError(undefined);
    setBusy(true);
    try {
      const r = await apiFetch<{ link: string; emailed: boolean }>(
        `/v1/projects/${pid}/invitations`,
        {
          body: { email: parsed.data.email },
        },
      );
      setLink({ email: parsed.data.email, url: r.link, emailed: r.emailed });
      setCopied(false);
      setEmail('');
      await refresh();
    } catch (err) {
      setInviteError(
        err instanceof ApiRequestError ? err.message : 'We could not save that. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const pending = data.data?.invitations.filter((i) => inviteState(i) !== 'joined') ?? [];

  return (
    <section aria-labelledby="people-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="people-title">People and invitations</h1>
      <p className="muted">
        {statusLabel(book.data.status)}. Memories are due by{' '}
        {formatDate(book.data.contribution_deadline)}.
      </p>

      {canManage && (
        <form onSubmit={invite} noValidate className="card">
          <Field
            label="Invite by email"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={inviteError}
            hint="Each person gets their own link. It works once, for 14 days."
          />
          <Button
            label={busy ? 'Inviting…' : 'Invite'}
            variant="primary"
            type="submit"
            isDisabled={busy}
          />
        </form>
      )}

      {link && (
        <div className="card" role="status">
          {link.emailed ? (
            <p>
              Invitation sent to <strong>{link.email}</strong>. You can also send this link
              yourself. It is shown only now.
            </p>
          ) : (
            <p>
              We could not email <strong>{link.email}</strong>. Copy this link and send it yourself:
              it is shown only now.
            </p>
          )}
          <input
            readOnly
            aria-label="Invitation link"
            value={link.url}
            onFocus={(e) => e.target.select()}
            data-testid="invite-link"
          />
          <Button label={copied ? 'Copied' : 'Copy link'} onClick={copy} />
        </div>
      )}
      <FormError message={notice} />

      {data.isPending && <p role="status">Loading people…</p>}
      {data.isError && (
        <p role="alert">We could not load the people in this book. Please reload.</p>
      )}
      {data.data && (
        <>
          <h2>Contributors</h2>
          <ul className="cards">
            {data.data.members.map((m) => (
              <li key={m.user_id}>
                <span>
                  {m.profiles?.display_name || 'Unnamed'} <span className="muted">({m.role})</span>
                </span>
                <Badge label={data.data.submitted.has(m.user_id) ? 'submitted' : 'joined'} />
                {canManage && m.role !== 'organiser' && m.user_id !== session?.user.id && (
                  <Button
                    label="Remove"
                    variant="ghost"
                    onClick={() => {
                      if (
                        confirm(
                          `Remove ${m.profiles?.display_name || 'this person'}? They lose access now. Files they already downloaded cannot be recalled.`,
                        )
                      ) {
                        void act(() =>
                          apiFetch(`/v1/projects/${pid}/members/${m.user_id}`, {
                            method: 'DELETE',
                          }),
                        );
                      }
                    }}
                  />
                )}
              </li>
            ))}
          </ul>

          {pending.length > 0 && (
            <>
              <h2>Invitations</h2>
              <ul className="cards">
                {pending.map((i) => {
                  const state = inviteState(i);
                  return (
                    <li key={i.id}>
                      <span>{i.email}</span>
                      <span className="badge">
                        {state}
                        {i.resend_count > 0 &&
                          `, ${i.resend_count} reminder${i.resend_count > 1 ? 's' : ''} sent`}
                      </span>
                      {canManage && state !== 'withdrawn' && (
                        <span className="row">
                          <Button
                            label="Resend"
                            variant="ghost"
                            onClick={() =>
                              act(async () => {
                                const r = await apiFetch<{ link: string; emailed: boolean }>(
                                  `/v1/projects/${pid}/invitations/${i.id}/resend`,
                                  { body: {} },
                                );
                                setLink({ email: i.email, url: r.link, emailed: r.emailed });
                                setCopied(false);
                              })
                            }
                          />
                          {state === 'invited' && (
                            <Button
                              label="Withdraw"
                              variant="ghost"
                              onClick={() =>
                                act(() =>
                                  apiFetch(`/v1/projects/${pid}/invitations/${i.id}/withdraw`, {
                                    body: {},
                                  }),
                                )
                              }
                            />
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <PeopleInStory
            pid={pid}
            people={data.data.people}
            canEdit={canManage || book.data.role === 'editor'}
            onChange={refresh}
          />
        </>
      )}
    </section>
  );
}

function PeopleInStory({
  pid,
  people,
  canEdit,
  onChange,
}: {
  pid: string;
  people: { id: string; display_name: string; relationship_context: string }[];
  canEdit: boolean;
  onChange: () => Promise<unknown>;
}) {
  const [name, setName] = useState('');
  const [context, setContext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function add(e: FormEvent) {
    e.preventDefault();
    const body = { displayName: name, relationshipContext: context };
    const parsed = personCreateSchema.safeParse(body);
    if (!parsed.success) return setErrors(issuesToFields(parsed.error.issues));
    try {
      await apiFetch(`/v1/projects/${pid}/people`, { body });
      setName('');
      setContext('');
      setErrors({});
      await onChange();
    } catch (err) {
      setErrors({
        form: err instanceof Error ? err.message : 'We could not save that. Please try again.',
      });
    }
  }

  return (
    <>
      <h2>People in the story</h2>
      <p className="muted">
        Everyone the book is about, with or without an account. Being listed here is not consent.
      </p>
      {people.length === 0 && <p>No one listed yet.</p>}
      <ul className="cards">
        {people.map((p) => (
          <li key={p.id}>
            <span>{p.display_name}</span>
            {p.relationship_context && <span className="muted">{p.relationship_context}</span>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form onSubmit={add} noValidate className="card">
          <Field
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.displayName}
          />
          <Field
            label="Who are they to the group? (optional)"
            value={context}
            onChange={(e) => setContext(e.target.value)}
            error={errors.relationshipContext}
          />
          <FormError message={errors.form} />
          <Button label="Add person" type="submit" isDisabled={!name} />
        </form>
      )}
    </>
  );
}
