import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createBookAndInvite, fakeMicrophone, signInWithCode, uniqueEmail } from './helpers';

const photo = join(mkdtempSync(join(tmpdir(), 'sb-e2e-')), 'block-c.jpg');
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'color=c=orange:s=800x600',
  '-frames:v',
  '1',
  photo,
]);

test('contributor on a phone adds one photo and one recorded memory, survives offline, and submits', async ({
  browser,
}) => {
  const orgEmail = uniqueEmail('org');
  const ashaEmail = uniqueEmail('asha');
  const org = await (await browser.newContext()).newPage();
  const link = await createBookAndInvite(org, orgEmail, 'Block C memories', ashaEmail);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  await fakeMicrophone(ctx);
  const phone = await ctx.newPage();
  await phone.goto(link);
  await phone.getByRole('link', { name: 'Sign in to join' }).click();
  await signInWithCode(phone, ashaEmail, 'Asha');
  await phone.getByRole('link', { name: 'Add a memory' }).click();
  await expect(phone.getByRole('heading', { name: 'Add a memory' })).toBeVisible();

  // One photo
  await phone.getByText('Add a photo').locator('input[type=file]').setInputFiles(photo);
  await expect(phone.getByAltText('Your photo')).toBeVisible({ timeout: 20_000 });

  // One recorded voice note (fake microphone)
  await phone.getByRole('button', { name: /Record a voice note/ }).click();
  await expect(phone.getByText(/Recording… 0:0[2-9]/)).toBeVisible({ timeout: 10_000 });
  await phone.getByRole('button', { name: /Stop/ }).click();
  await expect(phone.getByLabel('Your recording')).toBeVisible();
  await phone.getByRole('button', { name: 'Use this recording' }).click();
  await expect(phone.getByLabel('Voice note', { exact: true })).toBeVisible({ timeout: 20_000 });

  // Typing while offline is kept on the device, then saved when back online
  await ctx.setOffline(true);
  await phone
    .getByLabel('Write it down')
    .fill('The night the power went out and Ravi brought the guitar.');
  await expect(phone.getByTestId('save-status')).toContainText('Offline');
  await ctx.setOffline(false);
  await expect(phone.getByTestId('save-status')).toContainText('Saved', { timeout: 10_000 });

  // Survives reload
  await phone.reload();
  await expect(phone.getByLabel('Write it down')).toHaveValue(/power went out/);

  // Organiser cannot see the draft yet
  await org.goto(org.url().replace(/\/people$/, ''));
  await expect(org.getByText('Nothing submitted yet.')).toBeVisible();

  await phone.getByRole('button', { name: 'Submit' }).click();
  await expect(phone.getByText('The organiser can see this memory now.')).toBeVisible();
  const wide = await phone.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > 390)
      .map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)}`),
  );
  expect(wide).toEqual([]);

  await org.reload();
  await org.getByRole('link', { name: /power went out/ }).click();
  await expect(org.getByAltText('Your photo')).toBeVisible();
  await expect(org.getByLabel('Voice note', { exact: true })).toBeVisible();
});
