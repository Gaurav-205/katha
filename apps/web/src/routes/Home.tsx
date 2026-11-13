import { useQuery } from '@tanstack/react-query';
import { APP_NAME } from '@storybook/shared';
import { apiFetch } from '../lib/api';

export function Home() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<{ ok: boolean; db: boolean }>('/health'),
    retry: false,
  });

  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title">{APP_NAME}</h1>
      <p>Turn your group's photos, voices and memories into one printed book.</p>
      <p role="status" data-testid="health">
        {health.isPending && 'Checking the server…'}
        {health.isError && 'The server is not reachable. Is `pnpm dev` running?'}
        {health.data &&
          (health.data.ok ? 'Server and database are up.' : 'Server is up, database is not.')}
      </p>
    </section>
  );
}
