import { useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Navigate, useSearchParams } from 'react-router';
import { Doorway } from '../components/Doorway';
import { Field } from '../components/Field';
import { BOT_CHECK_ON, Turnstile } from '../components/Turnstile';
import { safeNext, useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import corridor from '../sample/art/corridor.svg';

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
    if (!/\S+@\S+/.test(email)) return setError('Enter your email address, like name@example.com.');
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
    if (!/^\d{6}$/.test(code.trim())) return setError('Enter the 6 digits from the email.');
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
    <Doorway art={corridor} focus="92%" titleId="signin-title" title="Sign in to Katha">
      {!sent ? (
        <form onSubmit={sendCode} noValidate>
          <p>There is no password. We email you a code each time you sign in.</p>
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
          <Button
            label={busy ? 'Sending…' : 'Email me a code'}
            variant="primary"
            type="submit"
            isDisabled={busy || (BOT_CHECK_ON && !botToken)}
          />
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
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={error}
          />
          <Button
            label={busy ? 'Checking…' : 'Sign in'}
            variant="primary"
            type="submit"
            isDisabled={busy}
          />
          <Button
            label="Use a different email"
            variant="ghost"
            onClick={() => {
              setSent(false);
              setCode('');
              setError(undefined);
            }}
          />
        </form>
      )}
    </Doorway>
  );
}
