// Load test (M11) against a RUNNING API (`pnpm dev`, or just the API). Creates its own users and book; prints timings only.
//   pnpm load    20 contributors at once (create, 5 autosaves, submit) + a burst of 100 photo uploads
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const envPath = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
const API = process.env.VITE_API_URL ?? 'http://127.0.0.1:8787';
const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
});
const timings = [];

async function user() {
  const email = `load-${randomUUID().slice(0, 8)}@storybook.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const c = createClient(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false },
  });
  const { data: s } = await c.auth.signInWithPassword({ email, password });
  const token = s.session.access_token;
  const call = async (method, path, body) => {
    const t = performance.now();
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    timings.push({
      label: `${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`,
      ms: performance.now() - t,
      status: res.status,
    });
    return { status: res.status, body: json };
  };
  await call('POST', '/v1/me/profile', { displayName: email.slice(0, 12), adultAttested: true });
  return { id: data.user.id, email, call };
}

const pct = (xs, p) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
function report(title, rows) {
  const ms = rows.map((r) => r.ms);
  console.log(
    `${title}: ${rows.length} requests · p50 ${pct(ms, 50).toFixed(0)} ms · p95 ${pct(ms, 95).toFixed(0)} ms · max ${Math.max(...ms).toFixed(0)} ms · 5xx ${rows.filter((r) => r.status >= 500).length} · 4xx ${rows.filter((r) => r.status >= 400 && r.status < 500).length}`,
  );
}

const organiser = await user();
const pid = (
  await organiser.call('POST', '/v1/projects', { title: 'Load test', termsAccepted: true })
).body.id;
const people = await Promise.all(Array.from({ length: 20 }, () => user()));
for (const p of people) {
  const inv = await organiser.call('POST', `/v1/projects/${pid}/invitations`, { email: p.email });
  await p.call('POST', '/v1/invitations/claim', { token: inv.body.link.split('#')[1] });
}
timings.length = 0;

// 20 simultaneous active contributors
const t0 = performance.now();
await Promise.all(
  people.map(async (p, i) => {
    const cid = randomUUID();
    await p.call('POST', `/v1/projects/${pid}/contributions`, { id: cid });
    let version = 1;
    for (let k = 0; k < 5; k++) {
      const r = await p.call('PATCH', `/v1/projects/${pid}/contributions/${cid}`, {
        bodyText: `Memory ${i}, draft ${k}. `.repeat(20),
        version,
      });
      version = r.body.version;
    }
    await p.call('POST', `/v1/projects/${pid}/contributions/${cid}/submit`, { version });
  }),
);
report(`20 contributors (${((performance.now() - t0) / 1000).toFixed(1)} s wall)`, timings);

// Separate burst: 100 photo uploads (5 per person, at once), ~200 KB each
timings.length = 0;
const size = 200 * 1024;
const puts = [];
const t1 = performance.now();
await Promise.all(
  people.map(async (p) => {
    const cid = randomUUID();
    await p.call('POST', `/v1/projects/${pid}/contributions`, { id: cid });
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const body = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(size - 4)]);
        const req = await p.call('POST', `/v1/projects/${pid}/uploads`, {
          contributionId: cid,
          kind: 'photo',
          mimeType: 'image/jpeg',
          byteSize: body.length,
        });
        const t = performance.now();
        const put = await fetch(req.body.upload.url, {
          method: 'PUT',
          body,
          headers: req.body.upload.headers,
        });
        puts.push({ ms: performance.now() - t, status: put.status });
        await p.call('POST', `/v1/projects/${pid}/assets/${req.body.assetId}/complete`, {
          sha256: createHash('sha256').update(body).digest('hex'),
        });
      }),
    );
  }),
);
report('upload burst: API calls', timings);
report('upload burst: storage PUTs', puts);
console.log(
  `upload burst: 100 files × ${size / 1024} KB = ${((100 * size) / 1024 / 1024).toFixed(1)} MB in ${((performance.now() - t1) / 1000).toFixed(1)} s (network: local loopback, one machine)`,
);
