import { expect, test } from '@playwright/test';
import { signInWithCode, uniqueEmail } from './helpers';

test('organiser creates a book and invites; contributor claims on a phone', async ({ browser }) => {
  const organiserEmail = uniqueEmail('org');
  const contributorEmail = uniqueEmail('asha');

  // Organiser
  const org = await (await browser.newContext()).newPage();
  await org.goto('/books/new');
  await signInWithCode(org, organiserEmail, 'Meera');
  await expect(org.getByRole('heading', { name: 'Create a book' })).toBeVisible();
  await org.getByRole('button', { name: 'Create book' }).click();
  await expect(org.getByText('Give the book a title')).toBeVisible(); // inline validation
  await org.getByLabel('Title').fill('Block C, 2019–2023');
  await org.getByLabel('Occasion').fill('Graduation');
  await org.getByLabel(/I agree to the terms/).check();
  await org.getByRole('button', { name: 'Create book' }).click();

  await expect(org.getByRole('heading', { name: 'People and invitations' })).toBeVisible();
  await org.getByLabel('Invite by email').fill(contributorEmail);
  await org.getByRole('button', { name: 'Invite', exact: true }).click();
  const link = await org.getByTestId('invite-link').inputValue();
  expect(link).toMatch(/\/invite#[A-Za-z0-9_-]{43}$/);
  await expect(org.getByText('Collecting memories')).toBeVisible();
  await expect(org.locator('li', { hasText: contributorEmail })).toContainText('invited');

  // Contributor on a 390 px phone (project config)
  const phone = await (
    await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  ).newPage();
  await phone.goto(link);
  await expect(
    phone.getByRole('heading', { name: 'You are invited to a group book' }),
  ).toBeVisible();
  await phone.getByRole('link', { name: 'Sign in to join' }).click();
  await signInWithCode(phone, contributorEmail, 'Asha');
  await expect(phone.getByRole('heading', { name: 'Block C, 2019–2023' })).toBeVisible();
  await expect(phone.getByRole('link', { name: 'Add a memory' })).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Organiser sees them joined
  await org.reload();
  await expect(org.locator('li', { hasText: 'Asha' })).toContainText('joined');

  // Reusing the link reveals nothing
  await phone.goto(link);
  await expect(phone.getByRole('alert')).toContainText('does not work for this account');
});
