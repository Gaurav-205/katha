import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { profileUpdateSchema } from '@storybook/shared';
import { Field } from '../components/Field';
import { apiFetch, ApiRequestError, issuesToFields } from '../lib/api';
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
          : { form: 'Something went wrong.' },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="welcome-title">
      <h1 id="welcome-title">Welcome</h1>
      <form onSubmit={submit} noValidate>
        <Field
          label="What should the group call you?"
          autoComplete="nickname"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.displayName}
        />
        <div className="check">
          <input
            id="adult"
            type="checkbox"
            checked={adult}
            onChange={(e) => setAdult(e.target.checked)}
            aria-describedby={errors.adultAttested ? 'adult-err' : undefined}
          />
          <label htmlFor="adult">I am 18 or older</label>
        </div>
        {errors.adultAttested && (
          <p className="error" id="adult-err">
            {errors.adultAttested}
          </p>
        )}
        {errors.form && (
          <p className="error" role="alert">
            {errors.form}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </section>
  );
}
