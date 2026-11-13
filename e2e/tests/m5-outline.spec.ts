import { expect, test } from '@playwright/test';
import { createBookAndInvite, joinAndSubmit, signInWithCode, uniqueEmail } from './helpers';

test('approved facts become a six-chapter outline; the organiser approves; an edit needs approval again', async ({
  browser,
}) => {
  test.setTimeout(150_000);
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

  await org.goto(bookUrl);
  org.once('dialog', (d) => d.accept());
  await org.getByRole('button', { name: 'Stop collecting and check the facts' }).click();
  await expect(org.getByText('Checking the facts')).toBeVisible();
  await org.goto(`${bookUrl}/timeline`);
  await org.getByRole('button', { name: 'Find facts in submitted memories' }).click();
  await expect(org.getByText('one person told this')).toHaveCount(7, { timeout: 30_000 });

  const staff = await page();
  await staff.goto(`${bookUrl}/timeline`);
  await signInWithCode(staff, 'staff@storybook.test', 'Staff');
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

  await org.getByRole('button', { name: 'Edit' }).click();
  await org.getByLabel('Title of chapter 1').fill('How it started');
  await org.getByRole('button', { name: 'Move chapter 1 down' }).click();
  await org.getByRole('button', { name: 'Save as a new version' }).click();
  await expect(org.getByTestId('outline-status')).toHaveText(
    'Version 2 · Needs the organiser’s approval',
  );
  await expect(org.locator('.episode').nth(1)).toContainText('How it started');
});
