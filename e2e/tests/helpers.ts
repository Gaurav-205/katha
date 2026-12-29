import { expect, type BrowserContext, type Page } from '@playwright/test';
import { LOCAL_STAFF_TOTP_SECRET, totpCode } from '../../packages/shared/src/totp';

const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:55324';

/** Newest sign-in code emailed to `email` by local Supabase (Mailpit). */
async function latestCode(email: string, after: number): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await res.json()) as { messages: { ID: string; Created: string }[] };
    const fresh = messages.find((m) => Date.parse(m.Created) >= after - 1000);
    if (fresh) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as {
        Text: string;
      };
      const code = msg.Text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no sign-in code for ${email}`);
}

export const uniqueEmail = (who: string) =>
  `${who}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@storybook.test`;

/** Signs in with an emailed code from whatever page asks for it, then completes the 18+ welcome step. */
export async function signInWithCode(page: Page, email: string, name: string) {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  const sentAt = Date.now();
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('6-digit code').fill(await latestCode(email, sentAt));
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Seeded users have already confirmed 18+; new users see the welcome step.
  const welcome = page.getByRole('heading', { name: 'Welcome' });
  const isNew = await welcome.waitFor({ timeout: 4000 }).then(
    () => true,
    () => false,
  );
  if (!isNew) return;
  await page.getByLabel('What should the group call you?').fill(name);
  await page.getByLabel('I am 18 or older').check();
  await page.getByRole('button', { name: 'Continue' }).click();
}

/** Seeded staff: emailed code, then the authenticator code. */
export async function signInStaff(page: Page, email: string) {
  await signInWithCode(page, email, 'Staff');
  await expect(page.getByRole('heading', { name: 'Confirm it is you' })).toBeVisible();
  await page.getByLabel('Code from your app').fill(totpCode(LOCAL_STAFF_TOTP_SECRET));
  await page.getByRole('button', { name: 'Confirm' }).click();
}

/** Organiser creates a book and invites; returns the invite link. Leaves `page` on the people screen. */
export async function createBookAndInvite(
  page: Page,
  organiserEmail: string,
  title: string,
  inviteEmail: string,
) {
  await page.goto('/books/new');
  await signInWithCode(page, organiserEmail, 'Meera');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel(/I agree to the terms/).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByLabel('Invite by email').fill(inviteEmail);
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: inviteEmail })).toBeVisible();
  return page.getByTestId('invite-link').inputValue();
}

/** Replaces the microphone with a 440 Hz tone, so the app's MediaRecorder code runs on a real audio stream. */
export async function fakeMicrophone(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext();
      const osc = ac.createOscillator();
      const dest = ac.createMediaStreamDestination();
      osc.connect(dest);
      osc.start();
      await ac.resume();
      return dest.stream;
    };
  });
}

/** A contributor joins by link and submits one written memory. */
export async function joinAndSubmit(
  page: Page,
  link: string,
  email: string,
  name: string,
  memory: string,
) {
  await page.goto(link);
  await page.getByRole('link', { name: 'Sign in to join' }).click();
  await signInWithCode(page, email, name);
  await page.getByRole('link', { name: 'Add a memory' }).click();
  await page.getByLabel('Write it down').fill(memory);
  await expect(page.getByTestId('save-status')).toContainText('Saved', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('The organiser can see this memory now.')).toBeVisible();
}
