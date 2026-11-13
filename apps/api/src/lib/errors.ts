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
