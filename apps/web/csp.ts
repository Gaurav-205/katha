import type { Plugin } from 'vite';

const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * The Content Security Policy of the built app. If someone manages to put HTML or a script into a page, the
 * browser refuses to run it and refuses to send data to any host not named here. Built from the VITE_* addresses,
 * so it names exactly our own API, Supabase project and storage. Frame rules and HSTS cannot be set from HTML:
 * they are headers in render.yaml.
 */
export function buildCsp(env: Record<string, string | undefined>): string {
  const origin = (v?: string) => (v ? [new URL(v).origin] : []);
  const storage = origin(env.VITE_STORAGE_ORIGIN || env.VITE_SUPABASE_URL);
  const bot = env.VITE_TURNSTILE_SITE_KEY ? [TURNSTILE] : [];
  const rules: Record<string, string[]> = {
    'default-src': ["'none'"],
    'script-src': ["'self'", ...bot],
    // The book proof is shown as HTML with its own <style>, which inherits this policy.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...storage],
    'media-src': ["'self'", 'blob:', ...storage],
    'font-src': ["'self'", 'data:'],
    'connect-src': [
      "'self'",
      ...new Set([...origin(env.VITE_API_URL), ...origin(env.VITE_SUPABASE_URL), ...storage]),
    ],
    'frame-src': ["'self'", ...bot],
    'manifest-src': ["'self'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'object-src': ["'none'"],
  };
  return Object.entries(rules)
    .map(([k, v]) => `${k} ${v.join(' ')}`)
    .join('; ');
}

/** Adds the policy to index.html in production builds (the dev server needs inline scripts to reload pages). */
export const cspPlugin = (env: Record<string, string | undefined>): Plugin => ({
  name: 'katha-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: buildCsp(env) },
      injectTo: 'head-prepend',
    },
  ],
});
