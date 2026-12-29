import { Hono, type Context } from 'hono';
import type { TransactionSql } from 'postgres';
import {
  loadedChecksumsSchema,
  orderCreateSchema,
  PAYMENT_MOVES,
  QA_ITEMS,
  qaSchema,
  shipSchema,
  unitCreateSchema,
} from '@storybook/shared';
import { audit } from '../lib/audit';
import { ApiError, forbidden, mfaRequired, notFound, UUID_RE } from '../lib/errors';
import { limitCheckout } from '../lib/rate-limit';
import { parseBody } from '../lib/validate';
import { requireAdult, requireUser } from '../middleware/auth';
import { loadProject } from '../middleware/project';
import type { Env } from '../deps';

export const orderRoutes = new Hono<Env>();
orderRoutes.use('/v1/projects/:pid/orders', requireUser, requireAdult, loadProject);
orderRoutes.use('/v1/production/*', requireUser, async (c, next) => {
  if (c.get('user').needsMfa) throw mfaRequired();
  if (!c.get('user').isStaff) throw notFound(); // production screens exist only for StoryBook staff
  await next();
});

/** Organiser orders copies of an APPROVED edition. Paying never starts production by itself (D-11). */
orderRoutes.post('/v1/projects/:pid/orders', limitCheckout, async (c) => {
  const b = await parseBody(c, orderCreateSchema);
  const access = c.get('access');
  if (!access.actors.includes('organiser')) throw forbidden('Only the organiser places the order.');
  const deps = c.get('deps');
  const amount = b.copies * deps.pricing.pricePerCopyMinor;
  const order = await deps.sql.begin(async (tx) => {
    const [e] =
      await tx`select 1 from public.editions where id = ${b.editionId} and project_id = ${access.projectId} and status = 'approved'`;
    if (!e) throw new ApiError(422, 'edition_not_approved', 'Approve the edition before ordering.');
    const [o] = await tx<{ id: string }[]>`
      insert into public.orders (project_id, edition_id, copies, amount_minor, currency, payment_provider, shipping_address)
      values (${access.projectId}, ${b.editionId}, ${b.copies}, ${amount}, ${deps.pricing.currency}, 'mock', ${tx.json(b.shippingAddress)})
      returning id`;
    await audit(tx, {
      projectId: access.projectId,
      actorId: c.get('user').id,
      action: 'order.created',
      targetType: 'order',
      targetId: o!.id,
      detail: { copies: b.copies, amount },
    });
    return o!;
  });
  const checkout = await deps.payments.createCheckout({
    orderId: order.id,
    amountMinor: amount,
    currency: deps.pricing.currency,
    returnUrl: `${deps.appBaseUrl}/books/${access.projectId}/order`,
  });
  await deps.sql`update public.orders set provider_ref = ${checkout.providerRef} where id = ${order.id}`;
  return c.json(
    {
      orderId: order.id,
      amountMinor: amount,
      currency: deps.pricing.currency,
      redirectUrl: checkout.redirectUrl,
    },
    201,
  );
});

/**
 * Payment provider webhook. Idempotent: the order's status moves only along PAYMENT_MOVES, so replays and
 * out-of-order duplicates change nothing. Always 2xx for well-signed events so the provider stops retrying.
 */
orderRoutes.post('/v1/webhooks/payments/:provider', async (c) => {
  const deps = c.get('deps');
  if (c.req.param('provider') !== deps.payments.name) throw notFound();
  let event;
  try {
    event = await deps.payments.parseWebhook(
      await c.req.text(),
      c.req.header(deps.payments.signatureHeader) ?? null,
    );
  } catch {
    throw new ApiError(401, 'bad_signature', 'Invalid webhook.');
  }
  if (!event) return c.json({ ok: true, changed: false });
  const changed = await deps.sql.begin(async (tx) => {
    const [o] = await tx<{ id: string; project_id: string; payment_status: string }[]>`
      select id, project_id, payment_status from public.orders where provider_ref = ${event.providerRef} for update`;
    if (!o) return false;
    if (!PAYMENT_MOVES[o.payment_status]?.includes(event.status)) return false;
    await tx`update public.orders set payment_status = ${event.status} where id = ${o.id}`;
    await audit(tx, {
      projectId: o.project_id,
      actorId: null,
      action: 'payment.status_changed',
      targetType: 'order',
      targetId: o.id,
      detail: { from: o.payment_status, to: event.status },
    });
    return true;
  });
  return c.json({ ok: true, changed });
});

interface OrderRow {
  id: string;
  project_id: string;
  edition_id: string;
  copies: number;
  payment_status: string;
  fulfilment_status: string;
}
async function lockOrder(c: Context<Env>, tx: TransactionSql) {
  const oid = c.req.param('oid') ?? '';
  if (!UUID_RE.test(oid)) throw notFound();
  const [o] = await tx<
    OrderRow[]
  >`select id, project_id, edition_id, copies, payment_status, fulfilment_status from public.orders where id = ${oid} for update`;
  if (!o) throw notFound();
  return o;
}
const moveProject = async (
  tx: TransactionSql,
  projectId: string,
  actor: string,
  from: string,
  to: string,
) => {
  const r =
    await tx`update public.projects set status = ${to}, version = version + 1 where id = ${projectId} and status = ${from} returning id`;
  if (r.length)
    await audit(tx, {
      projectId,
      actorId: actor,
      action: 'project.transitioned',
      targetType: 'project',
      targetId: projectId,
      detail: { from, to },
    });
};

/** Start production: needs a paid order AND an approved, exported edition. */
orderRoutes.post('/v1/production/orders/:oid/start', async (c) => {
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const o = await lockOrder(c, tx);
    if (o.payment_status !== 'paid') throw new ApiError(422, 'not_paid', 'This order is not paid.');
    const [e] = await tx<
      { status: string; export_asset_id: string | null; invalidated_reason: string | null }[]
    >`select status, export_asset_id, invalidated_reason from public.editions where id = ${o.edition_id}`;
    if (e?.status !== 'approved')
      throw new ApiError(
        422,
        'edition_not_approved',
        `The edition is ${e?.status ?? 'missing'}${e?.invalidated_reason ? `: ${e.invalidated_reason}` : ''}. Only an approved edition can be produced.`,
      );
    if (!e.export_asset_id)
      throw new ApiError(422, 'not_exported', 'Export the edition package first.');
    if (o.fulfilment_status !== 'not_started')
      throw new ApiError(409, 'already_started', 'Production has already started.');
    await tx`update public.orders set fulfilment_status = 'printing' where id = ${o.id}`;
    await moveProject(tx, o.project_id, user.id, 'APPROVED_EDITION', 'IN_PRODUCTION');
    await audit(tx, {
      projectId: o.project_id,
      actorId: user.id,
      action: 'production.started',
      targetType: 'order',
      targetId: o.id,
    });
  });
  return c.json({ ok: true });
});

orderRoutes.post('/v1/production/orders/:oid/units', async (c) => {
  const { serial } = await parseBody(c, unitCreateSchema);
  const user = c.get('user');
  const unit = await c.get('deps').sql.begin(async (tx) => {
    const o = await lockOrder(c, tx);
    if (!['printing', 'assembling'].includes(o.fulfilment_status))
      throw new ApiError(422, 'wrong_stage', 'Units are registered during printing and assembly.');
    const [dup] = await tx`select 1 from public.device_units where serial = ${serial}`;
    if (dup) throw new ApiError(409, 'serial_taken', 'That serial is already registered.');
    const [u] = await tx<
      { id: string }[]
    >`insert into public.device_units (order_id, edition_id, serial) values (${o.id}, ${o.edition_id}, ${serial}) returning id`;
    await tx`update public.orders set fulfilment_status = 'assembling' where id = ${o.id}`;
    await audit(tx, {
      projectId: o.project_id,
      actorId: user.id,
      action: 'unit.registered',
      targetType: 'device_unit',
      targetId: u!.id,
      detail: { serial },
    });
    return u!;
  });
  return c.json(unit, 201);
});

interface UnitView {
  id: string;
  serial: string;
  order_id: string;
  project_id: string;
  project_title: string;
  edition_id: string;
  edition_version: number;
  manifest: { tracks: { button: number; file: string; sha256: string; chapter: string }[] } | null;
  loaded_checksums: Record<string, string> | null;
  qa_passed: boolean;
}
async function unitView(tx: TransactionSql, uid: string) {
  if (!UUID_RE.test(uid)) throw notFound();
  const [u] = await tx<UnitView[]>`
    select u.id, u.serial, u.order_id, o.project_id, p.title as project_title, u.edition_id, e.version as edition_version, e.manifest,
           u.loaded_checksums, u.qa_passed
      from public.device_units u join public.orders o on o.id = u.order_id join public.projects p on p.id = o.project_id
      join public.editions e on e.id = u.edition_id where u.id = ${uid}`;
  if (!u) throw notFound();
  return u;
}

/** Assembly view: project, order, edition and serial come first, so the wrong book is never loaded. */
orderRoutes.get('/v1/production/units/:uid', async (c) => {
  const u = await c.get('deps').sql.begin((tx) => unitView(tx, c.req.param('uid')));
  return c.json(u);
});

orderRoutes.post('/v1/production/units/:uid/loaded', async (c) => {
  const { checksums } = await parseBody(c, loadedChecksumsSchema);
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const u = await unitView(tx, c.req.param('uid'));
    await tx`update public.device_units set loaded_checksums = ${tx.json(checksums)}, qa_passed = false where id = ${u.id}`;
    await audit(tx, {
      projectId: u.project_id,
      actorId: user.id,
      action: 'unit.loaded',
      targetType: 'device_unit',
      targetId: u.id,
    });
  });
  return c.json({ ok: true });
});

/** QA passes only if every button's loaded checksum matches the manifest and every checklist item is recorded and passed. */
orderRoutes.post('/v1/production/units/:uid/qa', async (c) => {
  const { items } = await parseBody(c, qaSchema);
  const user = c.get('user');
  const out = await c.get('deps').sql.begin(async (tx) => {
    const u = await unitView(tx, c.req.param('uid'));
    const problems: string[] = [];
    for (const t of u.manifest?.tracks ?? []) {
      const got = u.loaded_checksums?.[String(t.button)];
      if (got !== t.sha256)
        problems.push(
          `Button ${t.button} (${t.chapter}): ${got ? 'loaded file does not match the approved track' : 'nothing recorded as loaded'}.`,
        );
    }
    if (!u.manifest?.tracks.length) problems.push('The edition manifest has no tracks.');
    for (const [key, label] of QA_ITEMS) {
      const item = items.find((i) => i.key === key);
      if (!item) problems.push(`${label}: not checked.`);
      else if (!item.passed)
        problems.push(`${label}: failed${item.note ? ` (${item.note})` : ''}.`);
    }
    const passed = problems.length === 0;
    await tx`update public.device_units set qa_checklist = ${tx.json(items)}, qa_passed = ${passed}, inspected_by = ${user.id}, inspected_at = now() where id = ${u.id}`;
    await audit(tx, {
      projectId: u.project_id,
      actorId: user.id,
      action: passed ? 'unit.qa_passed' : 'unit.qa_failed',
      targetType: 'device_unit',
      targetId: u.id,
      detail: { problems },
    });
    if (passed) {
      const [o] = await tx<{ copies: number; done: number }[]>`
        select o.copies, (select count(*)::int from public.device_units where order_id = o.id and qa_passed) as done from public.orders o where o.id = ${u.order_id}`;
      if (o!.done >= o!.copies) {
        await tx`update public.orders set fulfilment_status = 'qa' where id = ${u.order_id}`;
        await moveProject(tx, u.project_id, user.id, 'IN_PRODUCTION', 'QA_PASSED');
      }
    }
    return { passed, problems };
  });
  if (!out.passed)
    throw new ApiError(422, 'qa_failed', 'This unit did not pass QA.', { problems: out.problems });
  return c.json(out);
});

orderRoutes.post('/v1/production/orders/:oid/ship', async (c) => {
  const { trackingRef } = await parseBody(c, shipSchema);
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const o = await lockOrder(c, tx);
    if (o.fulfilment_status !== 'qa')
      throw new ApiError(422, 'qa_incomplete', 'Every unit must pass QA before shipping.');
    await tx`update public.orders set fulfilment_status = 'shipped', tracking_ref = ${trackingRef} where id = ${o.id}`;
    await moveProject(tx, o.project_id, user.id, 'QA_PASSED', 'SHIPPED');
    await audit(tx, {
      projectId: o.project_id,
      actorId: user.id,
      action: 'order.shipped',
      targetType: 'order',
      targetId: o.id,
      detail: { trackingRef },
    });
  });
  return c.json({ ok: true });
});

orderRoutes.post('/v1/production/orders/:oid/delivered', async (c) => {
  const user = c.get('user');
  await c.get('deps').sql.begin(async (tx) => {
    const o = await lockOrder(c, tx);
    if (o.fulfilment_status !== 'shipped')
      throw new ApiError(422, 'not_shipped', 'Ship the order first.');
    await tx`update public.orders set fulfilment_status = 'delivered' where id = ${o.id}`;
    await moveProject(tx, o.project_id, user.id, 'SHIPPED', 'DELIVERED');
    await audit(tx, {
      projectId: o.project_id,
      actorId: user.id,
      action: 'order.delivered',
      targetType: 'order',
      targetId: o.id,
    });
  });
  return c.json({ ok: true });
});
