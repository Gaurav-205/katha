import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { TokenClaims } from '../deps';

/** Verifies Supabase access tokens against the project's JWKS (asymmetric keys; cached by jose). */
export function supabaseTokenVerifier(supabaseUrl: string) {
  const issuer = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return async (token: string): Promise<TokenClaims> => {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: 'authenticated' });
    if (
      payload.role !== 'authenticated' ||
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string'
    ) {
      throw new Error('token is not a signed-in user');
    }
    return {
      userId: payload.sub,
      email: payload.email.toLowerCase(),
      aal: payload.aal === 'aal2' ? 'aal2' : 'aal1',
      sessionId: String(payload.session_id ?? payload.sub),
    };
  };
}
