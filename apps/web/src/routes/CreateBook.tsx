import { useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { FormError } from '../components/FormError';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { projectCreateSchema } from '@storybook/shared';
import { Field } from '../components/Field';
import { apiFetch, ApiRequestError, issuesToFields } from '../lib/api';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Screen 1: Create a book (organiser). */
export function CreateBook() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({
    title: '',
    occasion: '',
    intendedReader: '',
    groupName: '',
    periodText: '',
    finishBy: '',
    contributionDeadline: inDays(7),
    revisionRounds: '2',
  });
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      ...f,
      finishBy: f.finishBy || null,
      contributionDeadline: f.contributionDeadline || null,
      revisionRounds: Number(f.revisionRounds),
      termsAccepted: terms,
    };
    const parsed = projectCreateSchema.safeParse(body);
    if (!parsed.success) return setErrors(issuesToFields(parsed.error.issues));
    setErrors({});
    setBusy(true);
    try {
      const p = await apiFetch<{ id: string }>('/v1/projects', { body });
      await qc.invalidateQueries({ queryKey: ['my-books'] });
      navigate(`/books/${p.id}/people`);
    } catch (err) {
      setErrors(
        err instanceof ApiRequestError
          ? { ...err.fieldErrors(), form: err.message }
          : { form: 'We could not create the book. Please try again.' },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="create-title">
      <h1 id="create-title">Create a book</h1>
      <form onSubmit={submit} noValidate>
        <Field
          label="Title"
          value={f.title}
          onChange={set('title')}
          error={errors.title}
          hint="You can change it later."
        />
        <Field
          label="Occasion"
          value={f.occasion}
          onChange={set('occasion')}
          error={errors.occasion}
          hint="For example: graduation, a farewell, ten years of friendship."
        />
        <Field
          label="Who will read it?"
          value={f.intendedReader}
          onChange={set('intendedReader')}
          error={errors.intendedReader}
        />
        <Field
          label="Group name"
          value={f.groupName}
          onChange={set('groupName')}
          error={errors.groupName}
        />
        <Field
          label="Roughly when did this happen?"
          value={f.periodText}
          onChange={set('periodText')}
          error={errors.periodText}
          hint="For example: 2019 to 2023."
        />
        <Field
          label="Finish by (optional)"
          type="date"
          value={f.finishBy}
          onChange={set('finishBy')}
          error={errors.finishBy}
        />
        <Field
          label="Memories due by"
          type="date"
          value={f.contributionDeadline}
          onChange={set('contributionDeadline')}
          error={errors.contributionDeadline}
          hint="We suggest one week."
        />
        <Field
          label="Rounds of changes"
          type="number"
          min={0}
          max={5}
          value={f.revisionRounds}
          onChange={set('revisionRounds')}
          error={errors.revisionRounds}
        />
        <div className="card" aria-label="Theme">
          <strong>Theme: Classic</strong>
          <p className="muted">
            Warm paper, serif type, one photo per page. The pilot has one theme.
          </p>
        </div>
        <CheckboxInput
          label="I agree to the terms, and I will only invite adults (18+)"
          value={terms}
          onChange={(checked) => setTerms(checked)}
          status={
            errors.termsAccepted ? { type: 'error', message: errors.termsAccepted } : undefined
          }
        />
        <FormError message={errors.form} />
        <Button
          label={busy ? 'Creating…' : 'Create book'}
          variant="primary"
          type="submit"
          isDisabled={busy}
        />
      </form>
    </section>
  );
}
