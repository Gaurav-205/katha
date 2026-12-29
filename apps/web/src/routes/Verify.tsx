import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { Field } from '../components/Field';
import { safeNext, useSession } from '../lib/session';
import { supabase } from '../lib/supabase';

interface Setup {
  factorId: string;
  qr: string;
  secret: string;
}

/** Second sign-in step for the Katha team: a code from an authenticator app. First visit sets the app up. */
export function Verify() {
  const { session, loading } = useSession();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [factorId, setFactorId] = useState<string | null>();
  const [setup, setSetup] = useState<Setup>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const uid = session?.user.id;

  useEffect(() => {
    if (!uid) return;
    void supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (error) setError('We could not check your account. Please reload the page.');
      else setFactorId(data.totp[0]?.id ?? null);
    });
  }, [uid]);

  if (loading) return <p role="status">Loading…</p>;
  if (!session) return <Navigate to={`/sign-in?next=${encodeURIComponent('/verify')}`} replace />;

  async function startSetup() {
    setBusy(true);
    setError(undefined);
    // An earlier setup that was never finished would block a new one.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all.filter((x) => x.status === 'unverified') ?? [])
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
    setBusy(false);
    if (error) setError('We could not start the setup. Please try again.');
    else setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const id = setup?.factorId ?? factorId;
    if (!id) return;
    setBusy(true);
    setError(undefined);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code });
    setBusy(false);
    if (error) {
      setError('That code did not work. Wait for the next one in your app and try again.');
      return;
    }
    // Anything loaded before this step was loaded without team access: forget it, and load again what is on screen.
    void qc.resetQueries();
    navigate(next, { replace: true });
  }

  const askForCode = !!factorId || !!setup;
  return (
    <section aria-labelledby="verify-title">
      <h1 id="verify-title">Confirm it is you</h1>
      {factorId === undefined && !error && <p role="status">Loading…</p>}
      {factorId === null && !setup && (
        <>
          <p>
            Team accounts need a second step: a code from an authenticator app on your phone, such
            as Google Authenticator or 1Password.
          </p>
          <Button label="Set up my app" variant="primary" isDisabled={busy} onClick={startSetup} />
        </>
      )}
      {setup && (
        <>
          <p>Scan this with your authenticator app, then enter the code it shows.</p>
          <img src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} />
          <p>
            Cannot scan it? Enter this key by hand: <code>{setup.secret}</code>
          </p>
        </>
      )}
      {askForCode && (
        <form onSubmit={submit} noValidate>
          <Field
            label="Code from your app"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
            error={error}
          />
          <Button
            label={busy ? 'Checking…' : 'Confirm'}
            variant="primary"
            type="submit"
            isDisabled={busy || code.length !== 6}
          />
        </form>
      )}
      {!askForCode && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
