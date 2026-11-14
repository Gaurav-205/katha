import type { Sql } from 'postgres';
import type { Mailer, ObjectStore, PaymentProvider } from '@storybook/shared';

export interface TokenClaims {
  userId: string;
  email: string;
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
  log: (line: string) => void;
}

export interface AuthedUser {
  id: string;
  email: string;
  isStaff: boolean;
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
