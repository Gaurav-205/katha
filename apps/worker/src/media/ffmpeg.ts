import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Speech-friendly copy for transcription: mono, 16 kHz, lossless FLAC. Bit-exact flags and no metadata,
 * so the same input gives the same bytes on the same FFmpeg version.
 */
export async function toSpeechFlac(input: Uint8Array): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-ffmpeg-'));
  try {
    const src = join(dir, 'input');
    const out = join(dir, 'speech.flac');
    await writeFile(src, input);
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      src,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'flac',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      out,
    ]);
    return new Uint8Array(await readFile(out));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Cuts audio into FLAC pieces of at most `seconds` each, in order (for providers with a per-request length cap). */
export async function splitFlac(input: Uint8Array, seconds: number): Promise<Uint8Array[]> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-split-'));
  try {
    const src = join(dir, 'input.flac');
    await writeFile(src, input);
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      src,
      '-f',
      'segment',
      '-segment_time',
      String(seconds),
      '-c:a',
      'flac',
      join(dir, 'part-%04d.flac'),
    ]);
    const names = (await readdir(dir)).filter((n) => n.startsWith('part-')).sort();
    return Promise.all(names.map(async (n) => new Uint8Array(await readFile(join(dir, n)))));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
