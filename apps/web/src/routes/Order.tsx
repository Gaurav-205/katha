import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { Field } from '../components/Field';
import { apiFetch, ApiRequestError } from '../lib/api';
import { env } from '../lib/env';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface OrderRow {
  id: string;
  copies: number;
  amount_minor: number;
  currency: string;
  payment_status: string;
  fulfilment_status: string;
  tracking_ref: string | null;
  provider_ref: string | null;
  editions: { version: number; export_asset_id: string | null } | null;
}

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
const FULFIL: Record<string, string> = {
  not_started: 'Waiting to be made',
  printing: 'Printing',
  assembling: 'Assembling',
  qa: 'Checking',
  shipped: 'Shipped',
  delivered: 'Delivered',
  returned: 'Returned',
};

function useOrders(pid: string) {
  return useQuery({
    queryKey: ['orders', pid],
    queryFn: async () =>
      ((
        await supabase
          .from('orders')
          .select(
            'id, copies, amount_minor, currency, payment_status, fulfilment_status, tracking_ref, provider_ref, editions(version, export_asset_id)',
          )
          .eq('project_id', pid)
          .order('created_at', { ascending: false })
      ).data ?? []) as unknown as OrderRow[],
  });
}

/** Organiser: order printed copies of the approved edition and follow delivery. */
export function Order() {
  const { pid = '' } = useParams();
  const book = useBook(pid);
  const orders = useOrders(pid);
  const navigate = useNavigate();
  const edition = useQuery({
    queryKey: ['approved-edition', pid],
    queryFn: async () =>
      (
        await supabase
          .from('editions')
          .select('id, version')
          .eq('project_id', pid)
          .eq('status', 'approved')
          .maybeSingle()
      ).data as { id: string; version: number } | null,
  });
  const [copies, setCopies] = useState('1');
  const [a, setA] = useState({
    name: '',
    line1: '',
    line2: '',
    city: '',
    postcode: '',
    country: 'IN',
    phone: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (book.isPending || orders.isPending || edition.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  const set = (k: keyof typeof a) => (e: { target: { value: string } }) =>
    setA({ ...a, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await apiFetch<{ redirectUrl: string }>(`/v1/projects/${pid}/orders`, {
        body: { editionId: edition.data!.id, copies: Number(copies), shippingAddress: a },
      });
      // Real providers send the buyer to their hosted page; the mock checkout is a route in this app.
      if (/^https?:\/\//.test(r.redirectUrl)) window.location.assign(r.redirectUrl);
      else navigate(r.redirectUrl);
    } catch (err) {
      setErrors(
        err instanceof ApiRequestError
          ? { ...err.fieldErrors(), form: err.message }
          : { form: 'We could not place the order. You have not been charged. Please try again.' },
      );
    }
  }

  return (
    <section aria-labelledby="order-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="order-title">Order the book</h1>
      {orders.data!.map((o) => (
        <div key={o.id} className="card" data-testid="order">
          <p>
            {o.copies} cop{o.copies === 1 ? 'y' : 'ies'} of edition {o.editions?.version},{' '}
            {money(o.amount_minor, o.currency)}, payment {o.payment_status}.{' '}
            <strong>{FULFIL[o.fulfilment_status]}</strong>
            {o.tracking_ref && `, tracking number ${o.tracking_ref}`}
          </p>
          {['shipped', 'delivered'].includes(o.fulfilment_status) &&
            o.editions?.export_asset_id && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  apiFetch<{ original: string }>(
                    `/v1/projects/${pid}/assets/${o.editions!.export_asset_id}/url`,
                  ).then((r) => window.open(r.original, '_blank', 'noopener'))
                }
              >
                Download your digital copy (PDF, tracks, manifest)
              </button>
            )}
        </div>
      ))}
      {book.data.role === 'organiser' && edition.data ? (
        <form onSubmit={submit} noValidate>
          <Field
            label="Copies"
            type="number"
            min={1}
            max={20}
            value={copies}
            onChange={(e) => setCopies(e.target.value)}
            error={errors.copies}
          />
          <Field
            label="Name"
            value={a.name}
            onChange={set('name')}
            error={errors.shippingAddress}
          />
          <Field label="Address" value={a.line1} onChange={set('line1')} />
          <Field label="Address line 2 (optional)" value={a.line2} onChange={set('line2')} />
          <Field label="City" value={a.city} onChange={set('city')} />
          <Field label="Postcode" value={a.postcode} onChange={set('postcode')} />
          <Field
            label="Country code"
            value={a.country}
            onChange={set('country')}
            hint="Two letters, e.g. IN or US."
          />
          {errors.form && (
            <p className="error" role="alert">
              {errors.form}
            </p>
          )}
          <button className="primary">Continue to payment</button>
        </form>
      ) : (
        !orders.data!.length && <p>You can order once the edition is approved.</p>
      )}
    </section>
  );
}

/** Test-mode checkout for the mock payment provider (TBD-11). Sends the signed test webhook the way a provider would. */
export function MockCheckout() {
  const { oid = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const order = useQuery({
    queryKey: ['mock-order', oid],
    queryFn: async () =>
      (
        await supabase
          .from('orders')
          .select('id, project_id, amount_minor, currency, provider_ref, payment_status')
          .eq('id', oid)
          .maybeSingle()
      ).data as {
        id: string;
        project_id: string;
        amount_minor: number;
        currency: string;
        provider_ref: string;
        payment_status: string;
      } | null,
  });
  if (order.isPending) return <p role="status">Loading…</p>;
  if (!order.data) return <NotAvailable />;
  const o = order.data;
  async function pay() {
    const res = await fetch(`${env.VITE_API_URL}/v1/webhooks/payments/mock`, {
      method: 'POST',
      headers: { 'x-signature': 'mock-signature' },
      body: JSON.stringify({ providerRef: o.provider_ref, status: 'paid' }),
    });
    if (!res.ok) return setError('The test payment did not go through.');
    await qc.invalidateQueries({ queryKey: ['orders', o.project_id] });
    navigate(`/books/${o.project_id}/order`);
  }
  return (
    <section aria-labelledby="pay-title">
      <h1 id="pay-title">Test payment</h1>
      <p className="card">
        This is a test checkout. No real money moves. Amount: {money(o.amount_minor, o.currency)}.
      </p>
      <button type="button" className="primary" onClick={pay}>
        Pay (test)
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
