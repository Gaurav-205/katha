import { useState, type FormEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { TextArea } from '@astryxdesign/core/TextArea';
import { useQueryClient } from '@tanstack/react-query';
import {
  bookRequestSchema,
  MAX_REQUEST_FRIENDS,
  splitEmails,
  type StyleInterest,
} from '@storybook/shared';
import { Field } from '../components/Field';
import { FormError } from '../components/FormError';
import { apiFetch, ApiRequestError, type FieldIssue } from '../lib/api';

interface Result {
  projectId: string;
  invitations: { email: string; link: string }[];
  /** False = the invitations are saved but the emails did not go out. */
  emailed: boolean;
}

const STYLES: { value: StyleInterest; label: string; description: string }[] = [
  { value: 'classic', label: 'Classic', description: 'Warm paper, serif type, your photos.' },
  { value: 'comic', label: 'Comic', description: 'Your story in drawn panels.' },
  { value: 'fantasy', label: 'Fantasy', description: 'Your story told as an adventure.' },
];

/** One message per field; for the list of friends, names the address that is wrong. */
function toFields(issues: FieldIssue[], emails: string[]) {
  return Object.fromEntries(
    issues.map((i) => {
      const [field, index] = i.path;
      const which = field === 'friendEmails' && typeof index === 'number' ? emails[index] : null;
      return [String(field), which ? `Check this address: ${which}` : i.message];
    }),
  );
}

/** One form: makes the book, invites the friends and asks for the group call. */
export function Request() {
  const qc = useQueryClient();
  // One id per form, so pressing Send twice makes one book.
  const [id] = useState(() => crypto.randomUUID());
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [f, setF] = useState({ title: '', occasion: '', friends: '', preferredTimes: '' });
  const [style, setStyle] = useState<StyleInterest>('classic');
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Result>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { friends, ...fields } = f;
    const friendEmails = splitEmails(friends);
    const body = {
      ...fields,
      id,
      friendEmails,
      timeZone,
      styleInterest: style,
      termsAccepted: terms,
    };
    const parsed = bookRequestSchema.safeParse(body);
    if (!parsed.success)
      return setErrors(toFields(parsed.error.issues as FieldIssue[], friendEmails));
    setErrors({});
    setBusy(true);
    try {
      setDone(await apiFetch<Result>('/v1/requests', { body }));
      await qc.invalidateQueries({ queryKey: ['my-books'] });
    } catch (err) {
      setErrors({
        form:
          err instanceof ApiRequestError
            ? err.message
            : 'We could not send your request. Please try again.',
      });
    } finally {
      setBusy(false);
    }
  }

  if (done) return <Requested title={f.title} result={done} />;
  const err = (k: string) =>
    errors[k] ? ({ type: 'error', message: errors[k] } as const) : undefined;
  return (
    <section aria-labelledby="request-title">
      <h1 id="request-title">Request your book</h1>
      <p>
        Tell us about your group and we will arrange a call. You pay only when you order the book.
      </p>
      <form onSubmit={submit} noValidate>
        <Field
          label="Title"
          value={f.title}
          onChange={(e) => setF({ ...f, title: e.target.value })}
          error={errors.title}
          hint="For example: Block C, 2019. You can change it later."
        />
        <Field
          label="Occasion (optional)"
          value={f.occasion}
          onChange={(e) => setF({ ...f, occasion: e.target.value })}
          error={errors.occasion}
          hint="For example: a farewell, a wedding, ten years of friendship."
        />
        <TextArea
          label="Your friends’ emails (optional)"
          description={`One per line, up to ${MAX_REQUEST_FRIENDS}. We email each of them a link to join. You can add more later.`}
          rows={4}
          value={f.friends}
          onChange={(friends) => setF({ ...f, friends })}
          status={err('friendEmails')}
          autoCapitalize="none"
          hasSpellCheck={false}
        />
        <TextArea
          label="When does a group call suit you?"
          description={`Two or three choices help. For example: any evening after 8, or Sunday morning. Your time zone: ${timeZone}.`}
          rows={2}
          value={f.preferredTimes}
          onChange={(preferredTimes) => setF({ ...f, preferredTimes })}
          status={err('preferredTimes')}
        />
        <RadioList
          label="Which style would you like?"
          description="Every book is printed in Classic for now. Your answer tells us what to make next."
          value={style}
          onChange={(v: string) => setStyle(v as StyleInterest)}
        >
          {STYLES.map((s) => (
            <RadioListItem
              key={s.value}
              value={s.value}
              label={s.label}
              description={s.description}
            />
          ))}
        </RadioList>
        <CheckboxInput
          label="I agree to the terms, and I will only invite adults (18+)"
          value={terms}
          onChange={(checked) => setTerms(checked)}
          status={err('termsAccepted')}
        />
        <FormError message={errors.form} />
        <Button
          label={busy ? 'Sending…' : 'Send request'}
          variant="primary"
          type="submit"
          isDisabled={busy}
        />
      </form>
    </section>
  );
}

function Requested({ title, result }: { title: string; result: Result }) {
  const [copied, setCopied] = useState<string>();
  return (
    <section aria-labelledby="requested-title">
      <h1 id="requested-title">We have your request</h1>
      <p role="status">
        We will arrange a call for {title}. The time and the link will appear on your book’s page.
      </p>
      {result.invitations.length > 0 && (
        <div className="card">
          <h2>Your friends’ links</h2>
          <p>
            {result.emailed
              ? 'We emailed each of them their link. You can send it yourself too.'
              : 'We could not send the emails. Copy each link and send it yourself.'}{' '}
            Each link works once, for that person only, and is shown only now.
          </p>
          <ul className="cards">
            {result.invitations.map((i) => (
              <li key={i.email}>
                <span>{i.email}</span>
                <Button
                  label={copied === i.email ? 'Copied' : 'Copy link'}
                  aria-label={copied === i.email ? undefined : `Copy link for ${i.email}`}
                  variant="secondary"
                  onClick={() =>
                    navigator.clipboard.writeText(i.link).then(
                      () => setCopied(i.email),
                      () => window.prompt('Copy this link', i.link),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button label="Go to your book" variant="primary" href={`/books/${result.projectId}`} />
    </section>
  );
}
