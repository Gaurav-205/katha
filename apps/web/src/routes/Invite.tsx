import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { Doorway } from '../components/Doorway';
import roof from '../sample/art/roof.svg';
import { apiFetch, ApiRequestError } from '../lib/api';
import { RequireMember, useSession } from '../lib/session';

const KEY = 'storybook.inviteToken';

/** Read the token from the URL fragment once, keep it for the sign-in round trip, then drop it from the address bar. */
function takeToken(): string | null {
  const fromHash = window.location.hash.slice(1);
  try {
    if (fromHash) {
      sessionStorage.setItem(KEY, fromHash);
      history.replaceState(null, '', window.location.pathname);
    }
    return sessionStorage.getItem(KEY);
  } catch {
    return fromHash || null;
  }
}

export function Invite() {
  const [token] = useState(takeToken);
  // Signed-out visitors read what they are joining first, then choose to sign in.
  const { session, loading } = useSession();
  if (!token) {
    return (
      <section>
        <h1>Invitation link missing</h1>
        <p>Open the full link from your invitation email, or ask the organiser to send it again.</p>
      </section>
    );
  }
  return (
    <Doorway art={roof} focus="38%" titleId="invite-title" title="Your friends are making a book">
      <p>
        Add photos, voice notes and memories. Your drafts stay private until you submit them. After
        that, the organiser and the Katha editors can see them. Everyone in the book receives the
        finished copy.
      </p>
      {session ? (
        <RequireMember>
          <Claim token={token} />
        </RequireMember>
      ) : (
        !loading && (
          <Button
            label="Sign in to join"
            variant="primary"
            size="lg"
            href="/sign-in?next=%2Finvite"
          />
        )
      )}
    </Doorway>
  );
}

function Claim({ token }: { token: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    apiFetch<{ projectId: string }>('/v1/invitations/claim', { body: { token } })
      .then(async ({ projectId }) => {
        sessionStorage.removeItem(KEY);
        await qc.invalidateQueries({ queryKey: ['my-books'] });
        navigate(`/books/${projectId}`, { replace: true });
      })
      .catch((e: unknown) => {
        if (e instanceof ApiRequestError && e.code === 'invitation_invalid')
          sessionStorage.removeItem(KEY);
        setError(
          e instanceof Error ? e.message : 'We could not open the invitation. Please try again.',
        );
      });
  }, [token, navigate, qc]);

  if (error) {
    return (
      <div role="alert" className="card">
        <p>{error}</p>
        <Link to="/">Go to your books</Link>
      </div>
    );
  }
  return <p role="status">Joining the book…</p>;
}
