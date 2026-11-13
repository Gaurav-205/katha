import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiRequestError } from './api';

export interface MemoryFields {
  title: string;
  bodyText: string;
  context: Record<string, string>;
  excludeFromBook: boolean;
}

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'offline' | 'conflict' | 'error';

const key = (cid: string) => `storybook.draft.${cid}`;

function readLocal(cid: string): { fields: MemoryFields; baseVersion: number } | null {
  try {
    const raw = localStorage.getItem(key(cid));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocal(cid: string, fields: MemoryFields, baseVersion: number) {
  try {
    localStorage.setItem(key(cid), JSON.stringify({ fields, baseVersion }));
  } catch {
    // storage full or blocked: the server save still runs
  }
}

/**
 * Autosave for one memory: every change is kept in this browser first (survives reload and going offline),
 * then saved to the API after a short pause, with the version check (409 = changed elsewhere).
 */
export function useAutosave(
  pid: string,
  cid: string,
  server: { fields: MemoryFields; version: number },
) {
  const [fields, setFields] = useState<MemoryFields>(server.fields);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [localCopy, setLocalCopy] = useState<MemoryFields | null>(null);
  const version = useRef(server.version);
  const latest = useRef(fields);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inFlight = useRef<Promise<void> | null>(null);

  const save = useCallback(async (): Promise<void> => {
    if (inFlight.current) await inFlight.current;
    const sending = latest.current;
    const local = readLocal(cid);
    if (!local) return setStatus('saved');
    setStatus('saving');
    inFlight.current = (async () => {
      try {
        const r = await apiFetch<{ version: number }>(`/v1/projects/${pid}/contributions/${cid}`, {
          method: 'PATCH',
          body: { ...sending, version: version.current },
        });
        version.current = r.version;
        if (latest.current === sending) {
          localStorage.removeItem(key(cid));
          setStatus('saved');
        } else {
          writeLocal(cid, latest.current, r.version);
          setStatus('unsaved');
        }
      } catch (e) {
        if (e instanceof ApiRequestError && e.code === 'network') setStatus('offline');
        else if (e instanceof ApiRequestError && e.status === 409) {
          setLocalCopy(sending);
          setStatus('conflict');
        } else setStatus('error');
      } finally {
        inFlight.current = null;
      }
    })();
    await inFlight.current;
  }, [pid, cid]);

  // On open: a newer unsaved copy in this browser wins if it was based on the version the server still has.
  useEffect(() => {
    const local = readLocal(cid);
    if (!local) return;
    if (local.baseVersion === server.version) {
      latest.current = local.fields;
      setFields(local.fields);
      setStatus('unsaved');
      void save();
    } else {
      setLocalCopy(local.fields);
      setStatus('conflict');
    }
    // run once per memory
  }, [cid]);

  useEffect(() => {
    const retry = () => void save();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [save]);

  const update = useCallback(
    (patch: Partial<MemoryFields>) => {
      const next = { ...latest.current, ...patch };
      latest.current = next;
      setFields(next);
      writeLocal(cid, next, version.current);
      setStatus(navigator.onLine ? 'unsaved' : 'offline');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), 800);
    },
    [cid, save],
  );

  /** Save now (before submit). Returns the current version. */
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    await save();
    return version.current;
  }, [save]);

  /** After a conflict: drop the local copy and use the server's latest. */
  const discardLocal = useCallback(
    (fresh: { fields: MemoryFields; version: number }) => {
      localStorage.removeItem(key(cid));
      version.current = fresh.version;
      latest.current = fresh.fields;
      setFields(fresh.fields);
      setLocalCopy(null);
      setStatus('saved');
    },
    [cid],
  );

  const setVersion = (v: number) => {
    version.current = v;
  };

  return { fields, update, status, flush, localCopy, discardLocal, setVersion };
}
