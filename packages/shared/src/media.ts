/** Upload rules (docs/architecture.md "Storage"). Shared so the browser can refuse early with the same limits. */
export const UPLOAD_KINDS = ['photo', 'audio'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

const MB = 1024 * 1024;
export const MAX_BYTES: Record<UploadKind, number> = { photo: 25 * MB, audio: 100 * MB };

/** A small file can unpack into a huge picture; above this many pixels we refuse it. */
export const MAX_PHOTO_PIXELS = 120_000_000;

/** Types a browser may declare. The worker re-checks the real type from the file's bytes. */
export const DECLARED_TYPES: Record<UploadKind, readonly string[]> = {
  photo: ['image/jpeg', 'image/png', 'image/webp'],
  audio: [
    'audio/webm',
    'audio/ogg',
    'audio/mp4',
    'audio/x-m4a',
    'audio/aac',
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav',
  ],
};

/** Real types (sniffed from bytes) accepted per kind. Audio containers also checked with ffprobe for an audio-only stream. */
export const REAL_TYPES: Record<UploadKind, readonly string[]> = {
  photo: ['image/jpeg', 'image/png', 'image/webp'],
  audio: [
    'audio/webm',
    'video/webm',
    'audio/ogg',
    'audio/mp4',
    'video/mp4',
    'audio/x-m4a',
    'audio/aac',
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav',
  ],
};

/** Upload links expire after 10 minutes; view links after 5 (architecture.md). */
export const UPLOAD_URL_TTL_SECONDS = 600;
export const VIEW_URL_TTL_SECONDS = 300;

/** Plain-language reasons shown to the uploader when the worker rejects a file. */
export const REJECTION_MESSAGES: Record<string, string> = {
  upload_missing: 'The file did not finish uploading. Please try again.',
  too_large: 'This file is too big. Photos can be up to 25 MB and voice notes up to 100 MB.',
  size_mismatch: 'The file changed or was cut off while uploading. Please try again.',
  checksum_mismatch: 'The file was damaged while uploading. Please try again.',
  wrong_type:
    'This file is not a photo or voice note we can use. Photos: JPEG, PNG or WebP. Voice notes: most common audio formats.',
  too_many_pixels:
    'This photo has too many pixels (the limit is 120 megapixels). Please save a smaller copy and try again.',
  unreadable: 'We could not open this file. It may be damaged. Please try another one.',
};

export const fileSizeLabel = (bytes: number) =>
  bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const AUDIO_BY_EXT: Record<string, string> = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

/**
 * Browsers often label voice-note files as video (a .webm or .m4a container) or leave the type empty.
 * Map those to the audio type; the worker still checks the bytes and refuses anything with a video stream.
 */
export function declaredAudioType(fileType: string, fileName: string): string {
  const t = fileType.split(';')[0]!.toLowerCase();
  if (t === 'video/webm') return 'audio/webm';
  if (t === 'video/mp4' || t === 'video/quicktime') return 'audio/mp4';
  if (t) return t;
  return AUDIO_BY_EXT[fileName.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}
