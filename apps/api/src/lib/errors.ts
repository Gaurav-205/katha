import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** Typed API error. `code` is stable for the client; `message` is plain user-facing text. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = () =>
  // 404 also for "exists but you are not a member": never leak existence.
  new ApiError(404, 'not_found', 'We could not find that.');

export const forbidden = (message = 'You do not have permission to do that.') =>
  new ApiError(403, 'forbidden', message);

/** A staff account whose session has not passed the authenticator check. The web app sends them to /verify. */
export const mfaRequired = () =>
  new ApiError(403, 'mfa_required', 'Please confirm the code from your authenticator app first.');

export const staleVersion = (current: unknown) =>
  new ApiError(
    409,
    'version_conflict',
    'Someone else changed this while you were editing. Reload to see their changes, then try again.',
    { current },
  );

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
