import type { MailMessage } from '@storybook/shared';
import type { Deps } from '../deps';

/**
 * Sends mail after the database work is saved. A mail problem must never undo or hide that work, so this answers
 * true or false and the caller tells the person. Logs the mailing's key (ids only), never an address or a link.
 */
export async function trySend(
  deps: Deps,
  key: string,
  messages: MailMessage[] | Promise<MailMessage[]>,
): Promise<boolean> {
  try {
    const list = await messages;
    if (list.length) await deps.mailer.send(list, key);
    return true;
  } catch (e) {
    deps.log(
      JSON.stringify({ level: 'error', event: 'mail.failed', key, reason: (e as Error).name }),
    );
    return false;
  }
}

export const inviteMail = (deps: Deps, to: string, link: string): MailMessage => ({
  to,
  subject: 'You are invited to add memories to a Katha book',
  text: `You have been invited to add photos, voice notes and memories to a group book.\n\nOpen this link to join (it works for ${deps.inviteTtlDays} days, once):\n${link}\n\nYou will sign in with this email address before you see anything.`,
});

// The messages below go only to people already in the book, or to our own team, so they may name it.

export const requestReceivedMail = (deps: Deps, to: string, projectId: string, title: string) => ({
  to,
  subject: 'We have your Katha request',
  text: `Thank you. We will arrange a group call for “${title}” and email you the time.\n\nUntil then you can add photos and memories, and invite more friends:\n${deps.appBaseUrl}/books/${projectId}`,
});

export const teamRequestMail = (deps: Deps, to: string) => ({
  to,
  subject: 'A new group call to arrange',
  text: `Someone asked for a book and a call. Please reply within a day:\n${deps.appBaseUrl}/production/calls`,
});

export interface PlannedCall {
  title: string;
  scheduledAt: string;
  timeZone: string;
  meetingUrl: string;
}

const when = (c: PlannedCall) =>
  new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: c.timeZone,
    timeZoneName: 'short',
  }).format(new Date(c.scheduledAt));

export const callScheduledMail = (to: string, c: PlannedCall) => ({
  to,
  subject: 'Your Katha group call',
  text: `The group call for “${c.title}” is on ${when(c)}.\n\nJoin here:\n${c.meetingUrl}\n\nThe call will be recorded so we can write down what each of you says. If you do not want to be recorded, please do not join: you can add your memories in the app instead. You check your own words before they go in the book.\n\nIf you had an earlier time from us, this one replaces it.`,
});

export const callCancelledMail = (to: string, title: string) => ({
  to,
  subject: 'Your Katha group call is cancelled',
  text: `The group call for “${title}” will not happen at the time we sent you. You do not need to do anything.`,
});

export const wordsReadyMail = (deps: Deps, to: string, projectId: string, title: string) => ({
  to,
  subject: 'Your words from the call are ready to check',
  text: `We wrote down what you said on the call for “${title}”. Only you can see it.\n\nFix anything wrong, remove what you do not want, then submit it:\n${deps.appBaseUrl}/books/${projectId}`,
});

/** Addresses of everyone in the book now, through the one function the API may use for this. */
export async function mailMembers(
  deps: Deps,
  projectId: string,
  message: (to: string) => MailMessage,
  only?: (userId: string) => boolean,
) {
  const people = await deps.sql<{ user_id: string; email: string }[]>`
    select user_id, email from public.member_emails(${projectId})`;
  return people.filter((p) => !only || only(p.user_id)).map((p) => message(p.email));
}
