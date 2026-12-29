import { expect, test } from '@playwright/test';
import { signInStaff, signInWithCode, uniqueEmail } from './helpers';

test('a visitor reads the sample without an account and without any request to our servers', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const calls: string[] = [];
  page.on('request', (r) => {
    if (!/^(http:\/\/127\.0\.0\.1:5173|data:|blob:)/.test(r.url())) calls.push(r.url());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Get back a book');
  await page.getByRole('link', { name: 'Chapter 3: Lonavala, twice' }).click();
  const book = page.frameLocator('iframe[title="Sample book"]');
  await expect(book.getByRole('heading', { name: 'Lonavala, twice' })).toBeInViewport();
  await expect(page.getByText('Sample story, not real people.').first()).toBeVisible();

  // The slider moves the book, and works from the keyboard.
  const rail = page.getByRole('slider', { name: 'Page' });
  await rail.press('Home');
  await expect(book.getByRole('heading', { name: 'Block C, 2019' })).toBeInViewport();
  await rail.press('PageUp');
  await expect(book.getByRole('heading', { name: 'The kettle' })).toBeInViewport();
  await expect(rail).toHaveAttribute('aria-valuetext', /The kettle/);

  // A phone gets text at a readable size instead of shrunken pages.
  await page.setViewportSize({ width: 390, height: 844 });
  const words = page.getByText('They agree about the kettle.');
  await expect(words).toBeVisible();
  expect(await words.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(
    15,
  );
  expect(calls).toEqual([]);
  await context.close();
});

test('request a book, have the call, and each friend checks their own words', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const friendEmail = uniqueEmail('pal');
  const organiser = await (await browser.newContext()).newPage();
  const title = `Request ${Date.now()}`;
  await organiser.goto('/');
  await organiser.getByRole('link', { name: 'Request your book' }).first().click();
  await signInWithCode(organiser, uniqueEmail('asker'), 'Meera');

  await organiser.getByLabel('Title').fill(title);
  await organiser.getByLabel(/friends’ emails/).fill('good@storybook.test, not-an-email');
  await organiser.getByLabel('When does a group call suit you?').fill('Sunday after 6');
  await organiser.getByLabel(/I agree to the terms/).check();
  await organiser.getByRole('button', { name: 'Send request' }).click();
  await expect(organiser.getByText('Check this address: not-an-email')).toBeVisible();
  await organiser.getByLabel(/friends’ emails/).fill(friendEmail);
  await organiser.getByRole('radio', { name: /Comic/ }).check();
  await organiser.getByRole('button', { name: 'Send request' }).click();
  await expect(organiser.getByRole('heading', { name: 'We have your request' })).toBeVisible();
  await expect(organiser.getByRole('button', { name: /Copy link for pal/ })).toBeVisible();
  await organiser.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await organiser.getByRole('button', { name: /Copy link for pal/ }).click();
  const invite = await organiser.evaluate(() => navigator.clipboard.readText());
  const friend = await (await browser.newContext()).newPage();
  await friend.goto(invite);
  await friend.getByRole('link', { name: 'Sign in to join' }).click();
  await signInWithCode(friend, friendEmail, 'Arjun');
  await expect(friend.getByRole('heading', { name: title })).toBeVisible();

  await organiser.getByRole('link', { name: 'Go to your book' }).click();
  await expect(organiser.getByText('You asked for: Sunday after 6')).toBeVisible();

  const staff = await (await browser.newContext()).newPage();
  await staff.goto('/sign-in?next=/production/calls');
  await signInStaff(staff, 'staff4@storybook.test');
  const call = staff.getByRole('article', { name: title });
  await expect(call).toContainText('Would like: comic');
  const at = new Date(Date.now() + 3 * 86_400_000);
  await call
    .getByLabel(/Date and time/)
    .fill(
      `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}T19:30`,
    );
  await call.getByLabel('Meeting link').fill('https://example.com/room');
  await call.getByRole('button', { name: 'Set the call' }).click();
  await expect(call.getByText(/Use an https link from Google Meet/)).toBeVisible();
  await call.getByLabel('Meeting link').fill('https://meet.google.com/abc-defg-hij');
  await call.getByRole('button', { name: 'Set the call' }).click();
  await expect(call.getByRole('button', { name: 'Change the call' })).toBeVisible();

  await organiser.reload();
  await expect(organiser.getByText('This call will be recorded')).toBeVisible();
  await expect(organiser.getByRole('link', { name: 'Join the call' })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  );

  // The call has happened. Staff paste the transcript and say who is who.
  await staff.reload();
  await call.getByRole('link', { name: 'Add the transcript' }).click();
  await staff
    .getByLabel('Transcript')
    .fill('Meera: We met in August 2019.\nArjun J: I had a kettle. Do not print this.\n\nHello?');
  await expect(staff.getByLabel('Meera (5 words)').locator('option:checked')).toHaveText(
    'Meera (organiser)',
  );
  await expect(staff.getByText('1 line with no name will be left out')).toBeVisible();
  const make = staff.getByRole('button', { name: 'Make the drafts' });
  await make.click();
  await expect(staff.getByText('Choose who each speaker is, or leave them out.')).toBeVisible();
  await staff.getByLabel(/^Arjun J/).selectOption({ label: 'Arjun (contributor)' });
  await staff.getByLabel('Everyone on this call agreed to be recorded').check();
  await make.click();
  await expect(staff.getByText('Arjun: 1 draft')).toBeVisible();

  // Arjun sees only his own words, takes a line out and submits. Meera cannot see them until then.
  await organiser.reload();
  await expect(organiser.getByText('Your words from the call are ready')).toBeVisible();
  await expect(organiser.getByRole('link', { name: 'Our call' })).toHaveCount(1);
  await friend.reload();
  await friend.getByRole('link', { name: 'Our call' }).click();
  await expect(friend.getByText('From your group call')).toBeVisible();
  const words = friend.getByLabel('Write it down');
  await expect(words).toHaveValue('I had a kettle. Do not print this.');
  await words.fill('I had a kettle.');
  await friend.getByRole('button', { name: 'Submit' }).click();
  await expect(friend.getByText('The organiser can see this memory now.')).toBeVisible();
  await organiser.reload();
  await expect(organiser.getByRole('link', { name: 'Our call' })).toHaveCount(2);
});
