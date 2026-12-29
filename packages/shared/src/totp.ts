import { createHmac } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Key of the seeded local staff users (supabase/seed.sql). Never used outside local development. */
export const LOCAL_STAFF_TOTP_SECRET = 'KN2G64TZIJXW62ZNNRXWGYLMFVXW43DZ';

/** The 6-digit code an authenticator app shows for `secret` (RFC 6238). Only for tests and local dev staff sign-in. */
export function totpCode(secret: string, now = Date.now()): string {
  const bits = [...secret.toUpperCase().replace(/=+$/, '')]
    .map((ch) => BASE32.indexOf(ch).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
