# Staging

Staging runs on hosted Supabase (database, sign-in, file storage; Mumbai `ap-south-1`) and Render (API, worker, web; Singapore), defined in `render.yaml`. Deploys happen when CI passes on `main`.

## One-time setup

1. **Supabase project.** Create `katha-staging` in region Mumbai. Then, from the repo:
   - `supabase link --project-ref <ref>`
   - `supabase db push` (applies `supabase/migrations/`; do not run `seed.sql` on staging)
   - `supabase config push` (auth settings and the sign-in email template from `supabase/templates/`)
   - In the dashboard: Storage, create a **private** bucket `storybook-private`; Storage settings, enable the S3 protocol and create an access key.
   - Authentication, URL configuration: set the site URL to the `katha-web` URL.
   - Authentication, rate limits: one code a minute per person, and lower the hourly email and verification limits from the local values in `supabase/config.toml`. Check that `config push` did not set `max_frequency` to 1 second.
   - Authentication, multi-factor: turn on authenticator apps (TOTP).
   - Authentication, SMTP: the built-in sender allows only a few emails an hour. Add a real SMTP sender before inviting testers. Resend works here too (host `smtp.resend.com`, user `resend`, password = an API key).
2. **Render.** New Blueprint from `Gaurav-205/katha`; Render reads `render.yaml` and asks for every `sync: false` value:
   - `DATABASE_URL`, **different for the API and the worker**: the Supabase **session pooler** connection string (port 5432) with the user `katha_api.<ref>` or `katha_worker.<ref>`. Never the `postgres` user. First set a long random password for each in the SQL editor: `alter role katha_api login password '…';` and the same for `katha_worker`.
   - `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`: Supabase project settings, API keys. The secret key is not needed on any server.
   - `VITE_STORAGE_ORIGIN`: `https://<ref>.storage.supabase.co`. Without it the page policy blocks photos and uploads.
   - `SECURITY_ALERT_EMAIL`: who gets security notices. `VITE_TURNSTILE_SITE_KEY`: see `docs/security.md`.
   - `STORAGE_ENDPOINT` (`https://<ref>.storage.supabase.co/storage/v1/s3`), `STORAGE_REGION` (`ap-south-1`), storage key id and secret.
   - `APP_BASE_URL`: the `katha-web` URL. `VITE_API_URL`: the `katha-api` URL. The first deploy of `katha-web` needs a redeploy after both URLs exist.
   - `ANTHROPIC_API_KEY`: a key for the staging workspace only.
   - Leave the Razorpay and transcription keys empty while `PAYMENT_PROVIDER=mock` and `TRANSCRIBE_PROVIDER=mock`.
3. **Razorpay test mode** (when switching `PAYMENT_PROVIDER=razorpay`): test-mode key id and secret; a webhook to `<katha-api URL>/v1/webhooks/payments/razorpay` for `payment_link.paid`, `payment_link.cancelled`, `payment_link.expired`, with a secret that goes in `PAYMENT_WEBHOOK_SECRET`.

## After it is up

- Check `CLIENT_IP_HEADER`: send a request with a made-up `cf-connecting-ip` header and confirm Render replaces it. If it does not, clear the variable and ask Render which header to trust.
- Make staff accounts as described in `docs/security.md`.
- In Render, add a log alert for `SECURITY_ALERT`.
- Email (P-06): verify the sending domain at Resend, then fill in `RESEND_API_KEY` (a key that can only send) and `EMAIL_FROM`, and change `EMAIL_PROVIDER` to `resend` in `render.yaml`. `TEAM_EMAIL` gets a note for each new book request. Send yourself an invitation to check. Until then the screens say an email was sent, but it is only logged: copy the invite links and tell people about calls yourself. Sign-in codes go through Supabase Auth, not this setting.
- Add a log alert for `mail.failed`.
- Run the hosted M11 items in `docs/hardening.md`: `pnpm load` against the staging API from India on a throttled connection, and the restore drill.
