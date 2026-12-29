import type { Sql } from 'postgres';
import type { Mailer, ObjectStore, PaymentProvider } from '@storybook/shared';

export interface TokenClaims {
  userId: string;
  email: string;
  /** Supabase assurance level: `aal2` once this session passed the authenticator-app check. */
  aal: 'aal1' | 'aal2';
  sessionId: string;
}

/** Everything the API needs from the outside world. Tests pass their own. */
export interface Deps {
  sql: Sql;
  /** Verifies a Supabase access token; throws if invalid or expired. */
  verifyToken: (token: string) => Promise<TokenClaims>;
  mailer: Mailer;
  /** Private object storage; the API only signs URLs and checks objects. */
  store: ObjectStore;
  payments: PaymentProvider;
  pricing: { pricePerCopyMinor: number; currency: string };
  /** Web app origin, used for CORS and invite links. */
  appBaseUrl: string;
  inviteTtlDays: number;
  /** "provider/model" of the text model the worker uses; part of AI job idempotency keys. */
  textModelId: string;
  /** Request header holding the caller's address, set by the hosting proxy. Empty = use the socket address. */
  clientIpHeader?: string;
  /** Where security notices are emailed. */
  alertEmail?: string;
  /** Where new book requests are announced to the team. Empty = nowhere. */
  teamEmail?: string;
  log: (line: string) => void;
}

export interface AuthedUser {
  id: string;
  email: string;
  /** Staff account AND this session passed the authenticator check. Use this for every permission. */
  isStaff: boolean;
  /** Staff account that still has to pass the authenticator check; has no staff rights yet. */
  needsMfa: boolean;
  aal: 'aal1' | 'aal2';
  adult: boolean;
}

export interface ProjectAccess {
  projectId: string;
  status: import('@storybook/shared').ProjectStatus;
  version: number;
  /** Member role, or null for staff with no membership. */
  role: import('@storybook/shared').MemberRole | null;
  actors: import('@storybook/shared').Actor[];
}

export type Env = {
  Variables: {
    requestId: string;
    deps: Deps;
    user: AuthedUser;
    access: ProjectAccess;
  };
};
