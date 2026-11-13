import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createBookAndInvite, signInWithCode, uniqueEmail } from './helpers';

const voice = join(mkdtempSync(join(tmpdir(), 'sb-e2e-')), 'voice.webm');
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=330:duration=9',
  '-c:a',
  'libopus',
  voice,
]);

test('speaker checks their transcript: highlights, segment playback, correction with history, confirm', async ({
  browser,
}) => {
  test.setTimeout(90_000); // upload, then three background jobs: verify, speech copy, transcribe
  const org = await (await browser.newContext()).newPage();
  const ashaEmail = uniqueEmail('asha');
  const link = await createBookAndInvite(org, uniqueEmail('org'), 'Transcript book', ashaEmail);
  await org.getByLabel('Name').fill('Arjun');
  await org.getByRole('button', { name: 'Add person' }).click();
  await expect(org.locator('li', { hasText: 'Arjun' })).toBeVisible();

  const phone = await (
    await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  ).newPage();
  await phone.goto(link);
  await phone.getByRole('link', { name: 'Sign in to join' }).click();
  await signInWithCode(phone, ashaEmail, 'Asha');
  await phone.getByRole('link', { name: 'Add a memory' }).click();
  await phone.getByText('Or upload a voice note').locator('input[type=file]').setInputFiles(voice);

  const transcript = phone.getByLabel('Transcript');
  await expect(transcript).toBeVisible({ timeout: 30_000 });
  await expect(transcript.locator('mark', { hasText: 'Arjun' })).toBeVisible();
  await expect(transcript.getByRole('button', { name: /^Play / })).toHaveCount(3);

  // Playing a segment starts at its start and stops at its end
  await transcript.getByRole('button', { name: 'Play 0:04 to 0:08' }).click();
  const audio = phone.getByLabel('Voice note', { exact: true });
  await expect
    .poll(() =>
      audio.evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime >= 4 && a.currentTime < 5),
    )
    .toBe(true);
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.paused), { timeout: 8000 })
    .toBe(true);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(7.9);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeLessThan(8.6);

  // Correct the first line: markers are gone in the editor, the original stays visible in history
  await transcript.getByRole('button', { name: 'Correct text from 0:00' }).click();
  const box = transcript.getByLabel('Text from 0:00');
  await expect(box).toHaveValue('Mock transcript, part 1 of 3, about Arjun.');
  await box.fill('This is the story of how Arjun and I met.');
  await transcript.getByRole('button', { name: 'Save' }).click();
  await expect(transcript.getByText('This is the story of how Arjun and I met.')).toBeVisible();
  await transcript.getByText('Corrected 1 time').click();
  await expect(
    transcript.getByText('Heard as: Mock transcript, part 1 of 3, about Arjun.'),
  ).toBeVisible();

  await transcript.getByRole('button', { name: 'Confirm my transcript' }).click();
  await expect(transcript.getByText('Transcript confirmed')).toBeVisible();
  const wide = await phone.evaluate(
    () =>
      [...document.querySelectorAll('body *')].filter(
        (el) => el.getBoundingClientRect().right > 390,
      ).length,
  );
  expect(wide).toBe(0);
});
