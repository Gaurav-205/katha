import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
/** The audio types we accept. Without this, a playlist dressed up as audio could name other files to open. */
const AUDIO_FORMATS = 'matroska,webm,ogg,mov,mp4,m4a,aac,mp3,wav,flac';
const TEN_MINUTES = 10 * 60_000;

/**
 * Runs FFmpeg or ffprobe on a file somebody uploaded, assuming the file is hostile: it may only open local files
 * in an audio format (no playlists, no network addresses), one allocation is capped, it is killed after ten minutes, and it
 * does not inherit our environment, where the database and AI keys live.
 */
export function runMedia(tool: 'ffmpeg' | 'ffprobe', args: string[]) {
  return execFileAsync(
    tool,
    [
      '-max_alloc',
      String(512 * 1024 * 1024),
      '-protocol_whitelist',
      'file,pipe',
      '-format_whitelist',
      AUDIO_FORMATS,
      ...args,
    ],
    {
      timeout: TEN_MINUTES,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
      env: { PATH: process.env.PATH },
    },
  );
}
