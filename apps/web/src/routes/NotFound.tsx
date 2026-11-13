import { Link } from 'react-router';

export function NotFound() {
  return (
    <section aria-labelledby="nf-title">
      <h1 id="nf-title">Page not found</h1>
      <p>
        <Link to="/">Go to the start</Link>
      </p>
    </section>
  );
}
