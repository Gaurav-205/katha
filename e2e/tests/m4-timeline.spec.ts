import { expect, test } from '@playwright/test';
import { createBookAndInvite, joinAndSubmit, signInWithCode, uniqueEmail } from './helpers';

test('a disputed month becomes one claim with a question for each person; staff resolve it', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const newPage = async (mobile = false) =>
    (
      await browser.newContext(
        mobile ? { viewport: { width: 390, height: 844 }, isMobile: true } : {},
      )
    ).newPage();

  const org = await newPage();
  const ashaEmail = uniqueEmail('asha');
  const raviEmail = uniqueEmail('ravi');
  const linkAsha = await createBookAndInvite(org, uniqueEmail('org'), 'Timeline book', ashaEmail);
  await org.getByLabel('Invite by email').fill(raviEmail);
  await org.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(org.getByRole('status').filter({ hasText: raviEmail })).toBeVisible(); // wait for Ravi's own link
  const linkRavi = await org.getByTestId('invite-link').inputValue();
  for (const name of ['Meera', 'Arjun']) {
    await org.getByLabel('Name').fill(name);
    await org.getByRole('button', { name: 'Add person' }).click();
    await expect(org.getByLabel('Name')).toHaveValue(''); // saved; the organiser is also called Meera
  }
  const bookUrl = org.url().replace(/\/people$/, '');

  const asha = await newPage(true);
  await joinAndSubmit(
    asha,
    linkAsha,
    ashaEmail,
    'Asha',
    'Meera and Arjun met in August 2019 at the hostel.',
  );
  const ravi = await newPage(true);
  await joinAndSubmit(
    ravi,
    linkRavi,
    raviEmail,
    'Ravi',
    'Meera and Arjun met in September 2019 at the hostel.',
  );

  await org.goto(`${bookUrl}/timeline`);
  await org.getByRole('button', { name: 'Find facts in submitted memories' }).click();
  await expect(org.getByText('accounts differ')).toBeVisible({ timeout: 30_000 });
  await org.getByText('See both accounts').click();
  await expect(org.getByText('Account 1: August 2019')).toBeVisible();
  await expect(org.getByText('Account 2: September 2019')).toBeVisible();

  await asha.goto(`${bookUrl}/timeline`);
  await expect(asha.getByRole('heading', { name: 'Questions for you' })).toBeVisible();
  await expect(
    asha.getByText(
      /Asha remembers this as August 2019 and Ravi as September 2019|Ravi remembers this/,
    ),
  ).toBeVisible();
  await asha.getByLabel('Your answer').fill('It was the first week of term, so August.');
  await asha.getByRole('button', { name: 'Answer' }).click();
  await expect(asha.getByRole('heading', { name: 'Questions for you' })).toHaveCount(0);

  const staff = await newPage();
  await staff.goto(`${bookUrl}/timeline`);
  await signInWithCode(staff, 'staff@storybook.test', 'Staff');
  await expect(staff.getByText('“It was the first week of term, so August.”')).toBeVisible();
  await staff.getByRole('button', { name: 'Resolve' }).click();
  await staff.getByLabel('Use a wider date').check();
  await staff.getByLabel('Wider date', { exact: true }).fill('late summer 2019');
  await staff
    .getByLabel('Note (who decided, why)')
    .fill('Asha and Ravi agree it was the start of term');
  await staff.getByRole('button', { name: 'Save decision' }).click();
  await expect(staff.getByText('around late summer 2019')).toBeVisible();
  await expect(staff.getByText('Settled: Use a wider date')).toBeVisible();
});
