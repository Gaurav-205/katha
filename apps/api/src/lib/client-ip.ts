import { createHash } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import type { Env } from '../deps';

/**
 * A short hash of the caller's network address, for rate limits; the address itself is never stored.
 * Behind a proxy the socket address is the proxy, so production names the header its proxy sets (CLIENT_IP_HEADER).
 * That header must be one the proxy overwrites: a caller can put anything in X-Forwarded-For.
 */
export function clientKey(c: Context<Env>): string | null {
  const header = c.get('deps').clientIpHeader;
  let address: string | undefined;
  if (header) address = c.req.header(header)?.trim();
  else {
    try {
      address = getConnInfo(c).remote.address;
    } catch {
      address = undefined; // in-process test requests have no socket
    }
  }
  return address ? createHash('sha256').update(address).digest('hex').slice(0, 24) : null;
}
