// Verify an exported edition package on your laptop:
//   node scripts/verify-package.mjs path/to/package.tar
// Checks every file against checksums.sha256, that the manifest's checksums agree, and that tracks, buttons and
// chapters line up. Exit code 0 = good.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tar = process.argv[2];
if (!tar) {
  console.error('Usage: node scripts/verify-package.mjs package.tar');
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), 'storybook-package-'));
execFileSync('tar', ['-xf', tar, '-C', dir]);
const sha = (f) =>
  createHash('sha256')
    .update(readFileSync(join(dir, f)))
    .digest('hex');
const problems = [];

const lines = readFileSync(join(dir, 'checksums.sha256'), 'utf8').trim().split('\n');
for (const line of lines) {
  const [hash, name] = line.split(/\s+/);
  if (sha(name) !== hash) problems.push(`checksum mismatch: ${name}`);
}
const manifest = JSON.parse(readFileSync(join(dir, 'edition-manifest.json'), 'utf8'));
for (const [name, { sha256 }] of Object.entries(manifest.files))
  if (sha(name) !== sha256) problems.push(`manifest checksum mismatch: ${name}`);
const map = JSON.parse(readFileSync(join(dir, 'button-map.json'), 'utf8'));
const trackFiles = readdirSync(join(dir, 'tracks')).filter((f) => f.endsWith('.mp3'));
if (trackFiles.length !== map.buttons.length)
  problems.push(
    `tracks folder has ${trackFiles.length} files, button map has ${map.buttons.length}`,
  );
if (manifest.tracks.length !== manifest.chapters.length)
  problems.push(`${manifest.chapters.length} chapters but ${manifest.tracks.length} tracks`);
for (const t of manifest.tracks)
  if (sha(t.file) !== t.sha256)
    problems.push(`track ${t.file} does not match its approved checksum`);

console.log(
  `${manifest.project.title} · edition ${manifest.edition.version} · ${manifest.chapters.length} chapters · ${trackFiles.length} tracks · ${lines.length} files checked`,
);
if (problems.length) {
  console.error(problems.map((p) => `FAIL ${p}`).join('\n'));
  process.exit(1);
}
console.log('OK: every file matches its checksum.');
