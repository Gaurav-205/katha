import { createHash, randomBytes } from 'node:crypto';

/** Invitation token: 32 random bytes, URL-safe. Only the SHA-256 hash is stored. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Token goes in the URL fragment, so it never reaches server logs or Referer headers. */
export const inviteLink = (appBaseUrl: string, token: string) =>
  `${appBaseUrl.replace(/\/$/, '')}/invite#${token}`;
