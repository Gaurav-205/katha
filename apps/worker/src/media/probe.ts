import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface AudioProbe {
  hasAudio: boolean;
  hasVideo: boolean;
  durationMs: number | null;
}

/** ffprobe the bytes. Browser recordings (webm) often have no duration header, so fall back to decoding. */
export async function probeAudio(bytes: Uint8Array): Promise<AudioProbe> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-probe-'));
  const file = join(dir, 'input');
  try {
    await writeFile(file, bytes);
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type:format=duration',
      '-of',
      'json',
      file,
    ]);
    const info = JSON.parse(stdout) as {
      streams?: { codec_type: string }[];
      format?: { duration?: string };
    };
    const types = (info.streams ?? []).map((s) => s.codec_type);
    let seconds = Number(info.format?.duration);
    if (!Number.isFinite(seconds) && types.includes('audio')) {
      // Decode once and read the last timestamp ffmpeg reports.
      const { stderr } = await run(
        'ffmpeg',
        ['-v', 'info', '-nostats', '-i', file, '-f', 'null', '-'],
        { maxBuffer: 16 * 1024 * 1024 },
      );
      const times = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      const last = times.at(-1);
      if (last) seconds = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
    }
    return {
      hasAudio: types.includes('audio'),
      hasVideo: types.includes('video'),
      durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : null,
    };
  } catch {
    return { hasAudio: false, hasVideo: false, durationMs: null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
