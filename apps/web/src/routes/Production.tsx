import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { QA_ITEMS } from '@storybook/shared';
import { apiFetch, ApiRequestError } from '../lib/api';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';

interface QueueRow {
  id: string;
  copies: number;
  payment_status: string;
  fulfilment_status: string;
  projects: { title: string } | null;
  editions: { version: number; status: string } | null;
  device_units: { id: string; serial: string; qa_passed: boolean }[];
}

/** Screen 8 (staff): production queue, units, assembly view, QA and shipping. */
export function Production() {
  const profile = useProfile();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string>();
  const [serial, setSerial] = useState<Record<string, string>>({});
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [unit, setUnit] = useState<string | null>(null);
  const queue = useQuery({
    queryKey: ['production'],
    enabled: !!profile.data?.is_staff,
    queryFn: async () =>
      ((
        await supabase
          .from('orders')
          .select(
            'id, copies, payment_status, fulfilment_status, projects(title), editions(version, status), device_units(id, serial, qa_passed)',
          )
          .order('created_at')
      ).data ?? []) as unknown as QueueRow[],
  });
  if (profile.isPending) return <p role="status">Loading…</p>;
  if (!profile.data?.is_staff) return <p>This page is for the Katha team.</p>;
  const call = (fn: () => Promise<unknown>, done: string) =>
    fn().then(
      () => {
        setMsg(done);
        return qc.invalidateQueries({ queryKey: ['production'] });
      },
      (e: unknown) =>
        setMsg(
          e instanceof ApiRequestError &&
            Array.isArray((e.details as { problems?: string[] })?.problems)
            ? `${e.message} ${(e.details as { problems: string[] }).problems.join(' ')}`
            : e instanceof Error
              ? e.message
              : 'We could not save that step. Please try again.',
        ),
    );

  return (
    <section aria-labelledby="prod-title">
      <h1 id="prod-title">Production</h1>
      <p>
        <Link to="/production/calls">Group calls</Link>
      </p>
      {msg && <p role="status">{msg}</p>}
      {unit && (
        <Assembly
          unitId={unit}
          onDone={(m) => {
            setMsg(m);
            setUnit(null);
            void qc.invalidateQueries({ queryKey: ['production'] });
          }}
        />
      )}
      <ul className="cards">
        {queue.data?.map((o) => (
          <li key={o.id} className="production-order">
            <div>
              <strong>{o.projects?.title}</strong>, edition {o.editions?.version} (
              {o.editions?.status}), {o.copies} cop{o.copies === 1 ? 'y' : 'ies'}
              <br />
              <span className="muted">
                Payment {o.payment_status}, {o.fulfilment_status.replace('_', ' ')}, order{' '}
                {o.id.slice(0, 8)}
              </span>
            </div>
            <div className="row wrap">
              {o.fulfilment_status === 'not_started' && (
                <button
                  type="button"
                  onClick={() =>
                    call(
                      () => apiFetch(`/v1/production/orders/${o.id}/start`, { body: {} }),
                      'Production started.',
                    )
                  }
                >
                  Start production
                </button>
              )}
              {['printing', 'assembling'].includes(o.fulfilment_status) && (
                <>
                  <input
                    aria-label="Unit serial"
                    placeholder="Serial, e.g. SB-0001"
                    value={serial[o.id] ?? ''}
                    onChange={(e) => setSerial({ ...serial, [o.id]: e.target.value.toUpperCase() })}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        () =>
                          apiFetch(`/v1/production/orders/${o.id}/units`, {
                            body: { serial: serial[o.id] ?? '' },
                          }),
                        'Unit registered.',
                      )
                    }
                  >
                    Register unit
                  </button>
                </>
              )}
              {o.device_units.map((u) => (
                <button key={u.id} type="button" className="link" onClick={() => setUnit(u.id)}>
                  {u.serial} {u.qa_passed ? '✓' : ''}
                </button>
              ))}
              {o.fulfilment_status === 'qa' && (
                <>
                  <input
                    aria-label="Tracking reference"
                    value={tracking[o.id] ?? ''}
                    onChange={(e) => setTracking({ ...tracking, [o.id]: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        () =>
                          apiFetch(`/v1/production/orders/${o.id}/ship`, {
                            body: { trackingRef: tracking[o.id] ?? '' },
                          }),
                        'Shipped.',
                      )
                    }
                  >
                    Mark shipped
                  </button>
                </>
              )}
              {o.fulfilment_status === 'shipped' && (
                <button
                  type="button"
                  onClick={() =>
                    call(
                      () => apiFetch(`/v1/production/orders/${o.id}/delivered`, { body: {} }),
                      'Delivered.',
                    )
                  }
                >
                  Mark delivered
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface UnitView {
  id: string;
  serial: string;
  order_id: string;
  project_title: string;
  edition_version: number;
  manifest: { tracks: { button: number; chapter: string; sha256: string }[] } | null;
  loaded_checksums: Record<string, string> | null;
}

/** Assembly view: project, order, edition and unit serial in large text BEFORE anything is loaded. */
function Assembly({ unitId, onDone }: { unitId: string; onDone: (msg: string) => void }) {
  const view = useQuery({
    queryKey: ['unit', unitId],
    queryFn: () => apiFetch<UnitView>(`/v1/production/units/${unitId}`),
  });
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [qa, setQa] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string>();
  if (!view.data) return <p role="status">Loading unit…</p>;
  const u = view.data;
  const values = { ...u.loaded_checksums, ...loaded };
  const fail = (e: unknown) =>
    setError(
      e instanceof ApiRequestError
        ? [e.message, ...((e.details as { problems?: string[] })?.problems ?? [])].join(' ')
        : 'We could not save that step. Please try again.',
    );

  return (
    <div className="card assembly" role="region" aria-label="Assembly">
      <p className="assembly-ids" data-testid="assembly-ids">
        {u.project_title}
        <br />
        Order {u.order_id.slice(0, 8)}, Edition {u.edition_version}, Unit {u.serial}
      </p>
      <h2>Loaded tracks (read back from the module)</h2>
      {u.manifest?.tracks.map((t) => (
        <label key={t.button} className="field">
          Button {t.button}: {t.chapter}{' '}
          <span className="muted">(expected {t.sha256.slice(0, 12)}…)</span>
          <input
            aria-label={`Checksum button ${t.button}`}
            value={values[String(t.button)] ?? ''}
            onChange={(e) =>
              setLoaded({ ...loaded, [String(t.button)]: e.target.value.trim().toLowerCase() })
            }
          />
        </label>
      ))}
      <button
        type="button"
        onClick={() =>
          apiFetch(`/v1/production/units/${u.id}/loaded`, { body: { checksums: values } }).then(
            () => view.refetch(),
            fail,
          )
        }
      >
        Save loaded checksums
      </button>
      <h2>QA checklist</h2>
      {QA_ITEMS.map(([key, label]) => (
        <div className="check" key={key}>
          <input
            id={`qa-${key}`}
            type="checkbox"
            checked={!!qa[key]}
            onChange={(e) => setQa({ ...qa, [key]: e.target.checked })}
          />
          <label htmlFor={`qa-${key}`}>{label}</label>
        </div>
      ))}
      <button
        type="button"
        className="primary"
        onClick={() =>
          apiFetch(`/v1/production/units/${u.id}/qa`, {
            body: { items: QA_ITEMS.map(([key]) => ({ key, passed: !!qa[key] })) },
          }).then(() => onDone(`Unit ${u.serial} passed QA.`), fail)
        }
      >
        Record QA
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
