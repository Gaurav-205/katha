import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUDIO_SPEC } from '@storybook/shared';
import { runMedia } from './exec';

export interface TrackSettings {
  startMs: number;
  endMs: number;
  noiseReduction: boolean;
  spec?: typeof AUDIO_SPEC;
}

interface LoudnormStats {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

const loudnormJson = (stderr: string): LoudnormStats => {
  const m = stderr.match(/\{[\s\S]*?"target_offset"[\s\S]*?\}/);
  if (!m) throw new Error('ffmpeg loudnorm printed no stats');
  return JSON.parse(m[0]) as LoudnormStats;
};

export async function ffmpegVersion(): Promise<string> {
  const { stdout } = await runMedia('ffmpeg', ['-version']);
  return stdout.split('\n')[0]!.trim();
}

/**
 * Cuts a clip and makes the book track: gentle noise reduction only if asked, short fades, two-pass loudness
 * normalisation to the TBD-13 target, mono MP3. Bit-exact flags and no metadata so the same input and settings
 * give the same bytes on the same FFmpeg version. The original is only read.
 */
export async function makeTrack(
  original: Uint8Array,
  s: TrackSettings,
): Promise<{ mp3: Uint8Array; durationMs: number; lufs: number }> {
  const spec = s.spec ?? AUDIO_SPEC;
  const dir = await mkdtemp(join(tmpdir(), 'sb-track-'));
  try {
    const src = join(dir, 'input');
    const out = join(dir, 'track.mp3');
    await writeFile(src, original);
    const seconds = (s.endMs - s.startMs) / 1000;
    const fade = spec.fadeMs / 1000;
    const base = [
      s.noiseReduction ? 'afftdn=nf=-25' : '',
      `afade=t=in:d=${fade}`,
      `afade=t=out:st=${Math.max(0, seconds - fade).toFixed(3)}:d=${fade}`,
    ]
      .filter(Boolean)
      .join(',');
    const target = `I=${spec.integratedLufs}:TP=${spec.truePeakDb}:LRA=${spec.loudnessRange}`;
    const cut = [
      '-v',
      'info',
      '-nostats',
      '-i',
      src,
      '-ss',
      (s.startMs / 1000).toFixed(3),
      '-to',
      (s.endMs / 1000).toFixed(3),
      '-vn',
      '-ac',
      String(spec.channels),
    ];

    const pass1 = await runMedia('ffmpeg', [
      ...cut,
      '-af',
      `${base},loudnorm=${target}:print_format=json`,
      '-f',
      'null',
      '-',
    ]);
    const m = loudnormJson(pass1.stderr);
    const measured = `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
    await runMedia('ffmpeg', [
      '-y',
      ...cut,
      '-af',
      `${base},loudnorm=${target}:${measured}`,
      '-ar',
      String(spec.sampleRate),
      '-c:a',
      'libmp3lame',
      '-b:a',
      spec.bitrate,
      '-map_metadata',
      '-1',
      '-id3v2_version',
      '0',
      '-write_xing',
      '0',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      out,
    ]);

    const check = await runMedia('ffmpeg', [
      '-v',
      'info',
      '-nostats',
      '-i',
      out,
      '-af',
      `loudnorm=${target}:print_format=json`,
      '-f',
      'null',
      '-',
    ]);
    const probe = await runMedia('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      out,
    ]);
    return {
      mp3: new Uint8Array(await readFile(out)),
      durationMs: Math.round(Number(probe.stdout.trim()) * 1000),
      lufs: Number(loudnormJson(check.stderr).input_i),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
