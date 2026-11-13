import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { REJECTION_MESSAGES, type UploadKind } from '@storybook/shared';
import { apiFetch } from './api';
import { supabase } from './supabase';

/** SHA-256 of a file in chunks (pure JS, so it works without a secure context, e.g. a phone on the LAN). */
export async function hashFile(blob: Blob): Promise<string> {
  const h = sha256.create();
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    h.update(value);
  }
  return bytesToHex(h.digest());
}

interface UploadTicket {
  url: string;
  method: string;
  headers: Record<string, string>;
}

function put(ticket: UploadTicket, blob: Blob, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(ticket.method, ticket.url);
    for (const [k, v] of Object.entries(ticket.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) =>
      e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('upload refused'));
    xhr.onerror = () => reject(new Error('connection lost'));
    xhr.onabort = () => reject(new Error('cancelled'));
    xhr.send(blob);
  });
}

export type UploadState =
  | { phase: 'uploading'; pct: number }
  | { phase: 'checking' }
  | { phase: 'ready' }
  | { phase: 'rejected'; message: string }
  | { phase: 'failed'; message: string };

/**
 * Uploads one file to a memory. Pass `assetId` to retry an interrupted upload on the same asset
 * (no second asset is created). Calls `onState` as it goes; resolves with the asset id.
 */
export async function uploadToMemory(opts: {
  pid: string;
  cid: string;
  kind: UploadKind;
  blob: Blob;
  mimeType: string;
  assetId?: string;
  onAssetId: (id: string) => void;
  onState: (s: UploadState) => void;
}): Promise<void> {
  const { pid, blob, onState } = opts;
  try {
    onState({ phase: 'uploading', pct: 0 });
    const digest = hashFile(blob);
    let assetId = opts.assetId;
    let ticket: UploadTicket;
    if (assetId) {
      ticket = (
        await apiFetch<{ upload: UploadTicket }>(
          `/v1/projects/${pid}/assets/${assetId}/upload-url`,
          { body: {} },
        )
      ).upload;
    } else {
      const r = await apiFetch<{ assetId: string; upload: UploadTicket }>(
        `/v1/projects/${pid}/uploads`,
        {
          body: {
            contributionId: opts.cid,
            kind: opts.kind,
            mimeType: opts.mimeType,
            byteSize: blob.size,
          },
        },
      );
      assetId = r.assetId;
      ticket = r.upload;
      opts.onAssetId(assetId);
    }
    await put(ticket, blob, (pct) => onState({ phase: 'uploading', pct }));
    onState({ phase: 'checking' });
    await apiFetch(`/v1/projects/${pid}/assets/${assetId}/complete`, {
      body: { sha256: await digest },
    });
    // The worker checks the file; wait for its verdict (usually a second or two).
    for (let i = 0; i < 120; i++) {
      const { data } = await supabase
        .from('assets')
        .select('status, rejection_reason')
        .eq('id', assetId)
        .single();
      if (data?.status === 'ingested') return onState({ phase: 'ready' });
      if (data?.status === 'rejected') {
        return onState({
          phase: 'rejected',
          message: REJECTION_MESSAGES[data.rejection_reason ?? ''] ?? 'This file was not accepted.',
        });
      }
      await new Promise((r) => setTimeout(r, i < 10 ? 500 : 2000));
    }
    onState({
      phase: 'failed',
      message: 'Checking is taking longer than usual. Reload the page in a minute.',
    });
  } catch (e) {
    onState({
      phase: 'failed',
      message:
        e instanceof Error && e.message === 'connection lost'
          ? 'The connection dropped. Try again.'
          : e instanceof Error
            ? e.message
            : 'Upload failed. Try again.',
    });
  }
}
