import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createBookAndInvite, joinAndSubmit, signInWithCode, uniqueEmail } from './helpers';

const voice = join(mkdtempSync(join(tmpdir(), 'sb-e2e-')), 'voice.webm');
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=300:duration=9',
  '-c:a',
  'libopus',
  voice,
]);

test('approved facts become a six-chapter outline; the organiser approves; a chapter is drafted, checked and reviewed; an edit needs approval again', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = async () => (await browser.newContext()).newPage();
  const org = await page();
  const ashaEmail = uniqueEmail('asha');
  const link = await createBookAndInvite(org, uniqueEmail('org'), 'Outline book', ashaEmail);
  const bookUrl = org.url().replace(/\/people$/, '');
  const asha = await page();
  const story = Array.from(
    { length: 7 },
    (_, i) => `In ${2016 + i} we did thing number ${i + 1} together.`,
  ).join(' ');
  await joinAndSubmit(asha, link, ashaEmail, 'Asha', story);

  // A second memory with only a voice note (for M7)
  await asha.goto(bookUrl);
  await asha.getByRole('link', { name: 'Add a memory' }).click();
  await asha.getByText('Or upload a voice note').locator('input[type=file]').setInputFiles(voice);
  await expect(asha.getByLabel('Transcript')).toBeVisible({ timeout: 30_000 });
  await asha.getByRole('button', { name: 'Submit' }).click();
  await expect(asha.getByText('The organiser can see this memory now.')).toBeVisible();

  await org.goto(bookUrl);
  org.once('dialog', (d) => d.accept());
  await org.getByRole('button', { name: 'Stop collecting and check the facts' }).click();
  await expect(org.getByText('Checking the facts')).toBeVisible();
  await org.goto(`${bookUrl}/timeline`);
  await org.getByRole('button', { name: 'Find facts in submitted memories' }).click();
  await expect(org.getByText('one person told this')).toHaveCount(7, { timeout: 30_000 });

  const staff = await page();
  await staff.goto(`${bookUrl}/timeline`);
  await signInWithCode(staff, 'staff2@storybook.test', 'Staff');
  for (let i = 0; i < 7; i++) {
    await staff.getByRole('button', { name: 'Approve' }).first().click();
    await expect(staff.getByText('approved', { exact: true })).toHaveCount(i + 1);
  }

  await org.goto(`${bookUrl}/outline`);
  await org.getByRole('button', { name: 'Suggest an outline' }).click();
  await expect(org.getByTestId('outline-status')).toHaveText(
    'Version 1 · Needs the organiser’s approval',
    { timeout: 30_000 },
  );
  await expect(org.locator('.episode')).toHaveCount(6);
  await org.getByRole('button', { name: 'Approve this outline' }).click();
  await expect(org.getByTestId('outline-status')).toHaveText('Version 1 · Approved');

  // M6: chapter 1 drafted, checked, reviewed
  await staff.goto(`${bookUrl}/outline`);
  await staff.getByRole('link', { name: 'Open chapter' }).first().click();
  await staff.getByRole('button', { name: 'Draft this chapter' }).click();
  await expect(staff.getByTestId('chapter-status')).toContainText(
    'Version 1 · draft · check: 0 serious issues',
    { timeout: 30_000 },
  );
  await staff.getByRole('button', { name: 'Send for review' }).click();
  await expect(staff.getByTestId('chapter-status')).toContainText('in review');
  const chapterUrl = staff.url();

  await asha.goto(chapterUrl);
  await asha
    .getByLabel('Or tell the editor what is wrong')
    .fill('Please do not print the year of thing number 1.');
  await asha.getByLabel(/This is sensitive/).check();
  await asha.getByRole('button', { name: 'Object' }).click();
  await expect(asha.getByText('Your objection was sent to the editor.')).toBeVisible();

  await staff.reload();
  await staff.getByRole('button', { name: 'Approve chapter' }).click();
  await expect(
    staff.getByText('A sensitive objection is still open on this chapter.'),
  ).toBeVisible();
  await staff.getByRole('button', { name: 'Mark resolved' }).click();
  await staff.getByRole('button', { name: 'Approve chapter' }).click();
  await expect(staff.getByTestId('chapter-status')).toContainText('approved');

  // M7: a clip for chapter 1, approved by the speaker
  await staff.getByLabel('Recording').selectOption({ index: 1 });
  await staff.getByLabel('To').selectOption({ index: 1 });
  await staff.getByLabel('Gentle noise reduction').check();
  await staff.getByRole('button', { name: 'Add clip' }).click();
  await expect(staff.getByTestId('track')).toContainText('waiting for the speaker', {
    timeout: 30_000,
  });
  await expect(staff.getByTestId('track')).toContainText('LUFS');
  await asha.goto(chapterUrl);
  await asha.getByRole('button', { name: 'Approve my voice' }).click();
  await expect(asha.getByTestId('track')).toContainText('approved by the speaker');

  await org.goto(`${bookUrl}/outline`);
  await org.getByRole('button', { name: 'Edit' }).click();
  await org.getByLabel('Title of chapter 1').fill('How it started');
  await org.getByRole('button', { name: 'Move chapter 1 down' }).click();
  await org.getByRole('button', { name: 'Save as a new version' }).click();
  await expect(org.getByTestId('outline-status')).toHaveText(
    'Version 2 · Needs the organiser’s approval',
  );
  await expect(org.locator('.episode').nth(1)).toContainText('How it started');

  // M8: whole-book screen proof
  await org.goto(`${bookUrl}/proof`);
  await expect(org.getByTestId('proof-summary')).toContainText('pages · 8 × 8 in');
  const proof = org.frameLocator('iframe[title="Book proof"]');
  await expect(proof.locator('.page-chapter-opener')).toHaveCount(6);
  await expect(proof.locator('.page-chapter-opener').first()).toContainText(
    'Press 1 to hear this chapter',
  );
  expect((await proof.locator('.page').count()) % 4).toBe(0);

  // M9: the edition cannot be approved while chapters and tracks are missing
  await org.goto(`${bookUrl}/edition`);
  await org.getByRole('button', { name: 'Make a candidate edition' }).click();
  await expect(org.getByTestId('edition-status')).toHaveText('Waiting for approval');
  await expect(org.getByTestId('blockers')).toContainText('Chapter 2');
  await expect(org.getByRole('button', { name: 'Approve this edition' })).toBeDisabled();
});
