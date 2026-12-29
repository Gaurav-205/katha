import { useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useQueryClient } from '@tanstack/react-query';
import { BOOK_DELETE_GRACE_DAYS } from '@storybook/shared';
import { apiFetch } from '../lib/api';
import { formatDate } from '../lib/labels';
import { Field } from './Field';

interface Props {
  pid: string;
  title: string;
  deleteAfter: string | null;
  organiser: boolean;
}

/** Shown to everyone in the book while it is waiting to be deleted, so nobody loses memories by surprise. */
export function DeletionNotice({ pid, deleteAfter, organiser }: Omit<Props, 'title'>) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  if (!deleteAfter) return null;
  const keep = () =>
    apiFetch(`/v1/projects/${pid}/deletion`, { method: 'DELETE' }).then(
      () => qc.invalidateQueries({ queryKey: ['book', pid] }),
      (e: unknown) =>
        setError(
          e instanceof Error ? e.message : 'We could not cancel the deletion. Please try again.',
        ),
    );
  return (
    <div className="card" role="status">
      <p>
        <strong>This book will be deleted on {formatDate(deleteAfter)}.</strong> Its photos,
        recordings and memories go with it.
        {!organiser && ' Ask the organiser if you want it kept.'}
      </p>
      {organiser && <Button label="Keep this book" onClick={keep} />}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Organiser only: type the title to confirm. */
export function DeleteBook({ pid, title, deleteAfter, organiser }: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();
  if (!organiser || deleteAfter) return null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await apiFetch(`/v1/projects/${pid}/deletion`, { body: { title: typed } });
      await qc.invalidateQueries({ queryKey: ['book', pid] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not delete the book. Please try again.');
    }
  }
  if (!open)
    return <Button label="Delete this book" variant="ghost" onClick={() => setOpen(true)} />;
  return (
    <section aria-labelledby="delete-title">
      <h2 id="delete-title">Delete this book</h2>
      <form onSubmit={submit} noValidate>
        <p>
          Everything in it is removed for everyone after {BOOK_DELETE_GRACE_DAYS} days. Until then
          you can change your mind here.
        </p>
        <Field
          label={`Type “${title}” to confirm`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          error={error}
        />
        <Button label="Delete this book" type="submit" isDisabled={typed.trim() !== title.trim()} />
      </form>
    </section>
  );
}
