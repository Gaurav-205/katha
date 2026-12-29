import { useEffect, useRef } from 'react';
import { env } from '../lib/env';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
}
const api = () => (window as { turnstile?: TurnstileApi }).turnstile;
const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let loading: Promise<void> | undefined;
const loadScript = () =>
  (loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = undefined;
      reject(new Error('bot check did not load'));
    };
    document.head.append(s);
  }));

export const BOT_CHECK_ON = env.VITE_TURNSTILE_SITE_KEY !== '';

/** Cloudflare's bot check on the sign-in form. Renders nothing until a site key is configured. */
export function Turnstile({ onToken }: { onToken: (token: string | undefined) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!BOT_CHECK_ON) return;
    let id: string | undefined;
    let gone = false;
    loadScript().then(
      () => {
        if (gone || !box.current) return;
        id = api()?.render(box.current, {
          sitekey: env.VITE_TURNSTILE_SITE_KEY,
          callback: (t: string) => onToken(t),
          'expired-callback': () => onToken(undefined),
        });
      },
      () => onToken(undefined),
    );
    return () => {
      gone = true;
      if (id) api()?.remove(id);
    };
  }, [onToken]);
  return BOT_CHECK_ON ? <div ref={box} /> : null;
}
