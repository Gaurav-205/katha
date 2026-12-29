import { useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { FormError } from '../components/FormError';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { profileUpdateSchema } from '@storybook/shared';
import { Doorway } from '../components/Doorway';
import { Field } from '../components/Field';
import { apiFetch, ApiRequestError, issuesToFields } from '../lib/api';
import kettle from '../sample/art/kettle.svg';
import { safeNext, useProfile, useSession } from '../lib/session';

/** First run: name and 18+ attestation (D-10). */
export function Welcome() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const { session, loading } = useSession();
  const profile = useProfile();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [adult, setAdult] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (loading || profile.isPending) return <p role="status">Loading…</p>;
  if (!session) return <Navigate to={`/sign-in?next=${encodeURIComponent(next)}`} replace />;
  if (profile.data?.adult_attested_at) return <Navigate to={next} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = { displayName: name, adultAttested: adult };
    const parsed = profileUpdateSchema.safeParse(body);
    if (!parsed.success) return setErrors(issuesToFields(parsed.error.issues));
    setBusy(true);
    try {
      await apiFetch('/v1/me/profile', { body });
      await qc.invalidateQueries({ queryKey: ['profile'] });
      navigate(next, { replace: true });
    } catch (err) {
      setErrors(
        err instanceof ApiRequestError
          ? { ...err.fieldErrors(), form: err.message }
          : { form: 'We could not save your name. Please try again.' },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Doorway art={kettle} focus="55%" titleId="welcome-title" title="Welcome to Katha">
      <p>
        You and your friends tell the story, and it becomes a printed book. What you add stays
        private until you submit it.
      </p>
      <form onSubmit={submit} noValidate>
        <Field
          label="What should the group call you?"
          autoComplete="nickname"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.displayName}
        />
        <CheckboxInput
          label="I am 18 or older"
          value={adult}
          onChange={(checked) => setAdult(checked)}
          status={
            errors.adultAttested ? { type: 'error', message: errors.adultAttested } : undefined
          }
        />
        <FormError message={errors.form} />
        <Button
          label={busy ? 'Saving…' : 'Continue'}
          variant="primary"
          type="submit"
          isDisabled={busy}
        />
      </form>
    </Doorway>
  );
}
