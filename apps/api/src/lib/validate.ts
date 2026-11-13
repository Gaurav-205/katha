import type { Context } from 'hono';
import type { z } from 'zod';
import { ApiError } from './errors';

/** Parse a JSON body with a zod schema; 400 with field issues on failure. */
export async function parseBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(400, 'invalid_json', 'The request body must be JSON.');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(
      400,
      'validation_failed',
      'Some fields are missing or invalid.',
      result.error.issues,
    );
  }
  return result.data;
}
