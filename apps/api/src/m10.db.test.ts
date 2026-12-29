import { MockTextModel, MockTranscriber, QA_ITEMS } from '@storybook/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from '../../worker/src/handlers';
import { closePdfBrowser } from '../../worker/src/media/pdf';
import { createQueue } from '../../worker/src/queue';
import { runOnce } from '../../worker/src/runner';
import { readyBook, mp3, sha } from './test/fixtures';
import { createHarness, type TestUser } from './test/harness';

const h = createHarness();
afterAll(async () => {
  await closePdfBrowser();
  await h.close();
});
const queue = createQueue(h.workerSql);
async function drain() {
  for (let i = 0; i < 10; i++) {
    if (
      !(await runOnce({
        queue,
        transcriber: new MockTranscriber(),
        textModel: new MockTextModel(),
        sql: h.workerSql,
        store: h.store,
        handlers,
        workerId: 'w-m10',
        leaseSeconds: 120,
        log: () => {},
      }))
    )
      return;
  }
}

let organiser: TestUser, asha: TestUser, editor: TestUser, staff: TestUser;
beforeAll(async () => {
  [organiser, asha, editor, staff] = await Promise.all([
    h.user(),
    h.user(),
    h.user(),
    h.user({ staff: true }),
  ]);
});

const address = {
  name: 'Meera',
  line1: '12 Hostel Road',
  city: 'Pune',
  postcode: '411001',
  country: 'in',
};
const webhook = (body: unknown, signature = 'mock-signature') =>
  h.app.request('/v1/webhooks/payments/mock', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'x-signature': signature },
  });
const allQa = QA_ITEMS.map(([key]) => ({ key, passed: true }));

/** An approved, exported edition. */
async function exportedEdition() {
  const b = await readyBook(h, { organiser, asha, editor });
  const cand = await editor.call('POST', `/v1/projects/${b.pid}/editions`, {});
  await organiser.call('POST', `/v1/projects/${b.pid}/editions/${cand.body!.id}/approve`, {
    version: cand.body!.version,
  });
  await staff.call('POST', `/v1/projects/${b.pid}/editions/${cand.body!.id}/export`, {});
  await drain();
  return { ...b, editionId: cand.body!.id as string };
}
const projectStatus = async (pid: string) =>
  (await h.sql`select status from public.projects where id = ${pid}`)[0]!.status;

describe('orders and payments', () => {
  it('replaying the same payment webhook ten times makes one state change; payment does not start production', async () => {
    const b = await exportedEdition();
    expect(
      (
        await asha.call('POST', `/v1/projects/${b.pid}/orders`, {
          editionId: b.editionId,
          copies: 1,
          shippingAddress: address,
        })
      ).status,
    ).toBe(403);
    const o = await organiser.call('POST', `/v1/projects/${b.pid}/orders`, {
      editionId: b.editionId,
      copies: 2,
      shippingAddress: address,
    });
    expect(o.body).toMatchObject({ amountMinor: 799800, currency: 'INR' });
    const [row] =
      await h.sql`select provider_ref, shipping_address from public.orders where id = ${o.body!.orderId}`;
    expect(row!.shipping_address.country).toBe('IN');

    expect(
      (await webhook({ providerRef: row!.provider_ref, status: 'paid' }, 'forged')).status,
    ).toBe(401);
    const results: { changed: boolean }[] = [];
    for (let i = 0; i < 10; i++)
      results.push(
        (await (await webhook({ providerRef: row!.provider_ref, status: 'paid' })).json()) as {
          changed: boolean;
        },
      );
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    // a late, older event cannot move it back
    expect(
      await (await webhook({ providerRef: row!.provider_ref, status: 'authorised' })).json(),
    ).toEqual({ ok: true, changed: false });
    const changes =
      await h.sql`select detail from public.audit_events where target_id = ${o.body!.orderId} and action = 'payment.status_changed'`;
    expect(changes.map((c) => c.detail)).toEqual([{ from: 'pending', to: 'paid' }]);
    expect(await projectStatus(b.pid)).toBe('APPROVED_EDITION');
    const [ord] =
      await h.sql`select fulfilment_status from public.orders where id = ${o.body!.orderId}`;
    expect(ord!.fulfilment_status).toBe('not_started');
  });

  it('only an approved edition can be ordered or produced; unpaid orders cannot start', async () => {
    const b = await exportedEdition();
    const o = await organiser.call('POST', `/v1/projects/${b.pid}/orders`, {
      editionId: b.editionId,
      copies: 1,
      shippingAddress: address,
    });
    expect(
      (await staff.call('POST', `/v1/production/orders/${o.body!.orderId}/start`, {})).body!.error
        .code,
    ).toBe('not_paid');
    const [row] = await h.sql`select provider_ref from public.orders where id = ${o.body!.orderId}`;
    await webhook({ providerRef: row!.provider_ref, status: 'paid' });
    await editor.call('PATCH', `/v1/projects/${b.pid}/claims/${b.c1}`, {
      statement: 'Changed after approval.',
      version: 1,
    }); // invalidates the edition
    const r = await staff.call('POST', `/v1/production/orders/${o.body!.orderId}/start`, {});
    expect(r).toMatchObject({ status: 422, body: { error: { code: 'edition_not_approved' } } });
    expect(
      (await organiser.call('POST', `/v1/production/orders/${o.body!.orderId}/start`, {})).status,
    ).toBe(404);
  });
});

describe('production and QA', () => {
  it('a unit with one mismatched track cannot pass QA; with every checksum and item it passes; ship and deliver', async () => {
    const b = await exportedEdition();
    const o = await organiser.call('POST', `/v1/projects/${b.pid}/orders`, {
      editionId: b.editionId,
      copies: 1,
      shippingAddress: address,
    });
    const oid = o.body!.orderId;
    const [row] = await h.sql`select provider_ref from public.orders where id = ${oid}`;
    await webhook({ providerRef: row!.provider_ref, status: 'paid' });
    expect((await staff.call('POST', `/v1/production/orders/${oid}/start`, {})).status).toBe(200);
    expect(await projectStatus(b.pid)).toBe('IN_PRODUCTION');

    const unit = await staff.call('POST', `/v1/production/orders/${oid}/units`, {
      serial: `SB-${Date.now()}`,
    });
    expect(unit.status).toBe(201);
    const view = await staff.call('GET', `/v1/production/units/${unit.body!.id}`);
    expect(view.body).toMatchObject({
      project_title: 'Edition book',
      order_id: oid,
      edition_version: 1,
    });

    await staff.call('POST', `/v1/production/units/${unit.body!.id}/loaded`, {
      checksums: { '1': sha(mp3), '2': 'f'.repeat(64) },
    });
    const bad = await staff.call('POST', `/v1/production/units/${unit.body!.id}/qa`, {
      items: allQa,
    });
    expect(bad).toMatchObject({ status: 422, body: { error: { code: 'qa_failed' } } });
    expect(bad.body!.error.details.problems).toEqual([
      'Button 2 (Maggi): loaded file does not match the approved track.',
    ]);
    expect(
      (await h.sql`select qa_passed from public.device_units where id = ${unit.body!.id}`)[0]!
        .qa_passed,
    ).toBe(false);

    await staff.call('POST', `/v1/production/units/${unit.body!.id}/loaded`, {
      checksums: { '1': sha(mp3), '2': sha(mp3) },
    });
    const missingItem = await staff.call('POST', `/v1/production/units/${unit.body!.id}/qa`, {
      items: allQa.slice(1),
    });
    expect(missingItem.body!.error.details.problems).toEqual(['Page order: not checked.']);
    expect(
      (await staff.call('POST', `/v1/production/orders/${oid}/ship`, { trackingRef: 'IN123456' }))
        .body!.error.code,
    ).toBe('qa_incomplete');

    expect(
      (await staff.call('POST', `/v1/production/units/${unit.body!.id}/qa`, { items: allQa }))
        .status,
    ).toBe(200);
    expect(await projectStatus(b.pid)).toBe('QA_PASSED');
    expect(
      (await staff.call('POST', `/v1/production/orders/${oid}/ship`, { trackingRef: 'IN123456' }))
        .status,
    ).toBe(200);
    expect((await staff.call('POST', `/v1/production/orders/${oid}/delivered`, {})).status).toBe(
      200,
    );
    expect(await projectStatus(b.pid)).toBe('DELIVERED');

    const actions = (
      await h.sql`select action from public.audit_events where project_id = ${b.pid} and actor_id = ${staff.id} order by id`
    ).map((r) => r.action);
    for (const a of [
      'edition.export_requested',
      'production.started',
      'unit.registered',
      'unit.loaded',
      'unit.qa_failed',
      'unit.qa_passed',
      'order.shipped',
      'order.delivered',
    ]) {
      expect(actions, a).toContain(a);
    }
  });
});
