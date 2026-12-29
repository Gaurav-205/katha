import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { Field } from '../components/Field';
import { BOT_CHECK_ON, Turnstile } from '../components/Turnstile';
import { safeNext, useSession } from '../lib/session';
import { supabase } from '../lib/supabase';

/** Email sign-in with a 6-digit code (works on a phone even when the link would open elsewhere). */
export function SignIn() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const { session } = useSession();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [botToken, setBotToken] = useState<string>();
  const [error, setError] = useState<string>();

  if (session) return <Navigate to={next} replace />;

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: {
        shouldCreateUser: true,
        emailRedirectTo: `${window.location.origin}${next}`,
        captchaToken: botToken,
      },
    });
    setBusy(false);
    if (error)
      setError('We could not send the code. Check the email address and try again in a minute.');
    else setSent(true);
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: 'email',
    });
    setBusy(false);
    if (error) setError('That code did not work. Check it, or ask for a new one.');
  }

  return (
    <section aria-labelledby="signin-title">
      <h1 id="signin-title">Sign in</h1>
      {!sent ? (
        <form onSubmit={sendCode} noValidate>
          <p>We will email you a 6-digit code. No password needed.</p>
          <Field
            label="Email address"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
          />
          <Turnstile onToken={setBotToken} />
          <button className="primary" disabled={busy || !email || (BOT_CHECK_ON && !botToken)}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} noValidate>
          <p>
            We sent a code to <strong>{email}</strong>. It works for 10 minutes.
          </p>
          <Field
            label="6-digit code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={error}
          />
          <button className="primary" disabled={busy || code.trim().length !== 6}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              setSent(false);
              setCode('');
              setError(undefined);
            }}
          >
            Use a different email
          </button>
        </form>
      )}
    </section>
  );
}
