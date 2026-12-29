import { useState } from 'react';
import { CLAIM_RESOLUTIONS } from '@storybook/shared';
import { apiFetch } from '../lib/api';

export interface ClaimSource {
  id: string;
  excerpt: string;
  account: { dateText?: string; location?: string };
}
export interface Claim {
  id: string;
  statement: string;
  type: string;
  status: string;
  date_text: string;
  date_start: string | null;
  date_precision: string;
  location: string;
  resolution: string | null;
  resolution_note: string | null;
  version: number;
  claim_people: { person_id: string }[];
  claim_sources: ClaimSource[];
}

const STATUS: Record<string, string> = {
  contributor_reported: 'one person told this',
  corroborated: 'confirmed by two people',
  disputed: 'accounts differ',
  unresolved: 'date needs checking',
  approved: 'approved',
  excluded: 'left out',
};
const RESOLUTION: Record<string, string> = {
  single_account: 'Keep one account',
  approximate: 'Use a wider date',
  both_perspectives: 'Tell both versions',
  excluded: 'Leave it out',
};

/** "around August 2019" for month, season and year precision; exact text for days (product-spec screen 4). */
export function dateWording(c: Pick<Claim, 'date_text' | 'date_precision'>) {
  if (!c.date_text) return 'Date not known';
  return c.date_precision === 'day' ? c.date_text : `around ${c.date_text}`;
}

export function ClaimCard({
  pid,
  claim,
  names,
  editor,
  others,
  onChange,
}: {
  pid: string;
  claim: Claim;
  names: Map<string, string>;
  editor: boolean;
  others: Claim[];
  onChange: () => void;
}) {
  const [mode, setMode] = useState<'none' | 'edit' | 'resolve' | 'merge'>('none');
  const [error, setError] = useState<string>();
  const [statement, setStatement] = useState(claim.statement);
  const [dateText, setDateText] = useState(claim.date_text);
  const [resolution, setResolution] = useState<string>('both_perspectives');
  const [keep, setKeep] = useState(claim.claim_sources[0]?.id ?? '');
  const [wider, setWider] = useState('');
  const [note, setNote] = useState('');
  const [mergeWith, setMergeWith] = useState('');
  const people = claim.claim_people.map((p) => names.get(p.person_id) ?? 'Someone');
  const disputed = claim.status === 'disputed';

  async function act(path: string, body: unknown, method = 'POST') {
    setError(undefined);
    try {
      await apiFetch(`/v1/projects/${pid}/claims/${claim.id}${path}`, { method, body });
      setMode('none');
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not save that fact. Please try again.');
    }
  }

  return (
    <li className={`claim claim-${claim.status}`}>
      <div className="claim-head">
        <span className="badge">{STATUS[claim.status] ?? claim.status}</span>
        <span className="muted">{dateWording(claim)}</span>
      </div>
      <p className="claim-statement">{claim.statement}</p>
      {people.length > 0 && <p className="muted">With {people.join(', ')}</p>}
      {claim.resolution && (
        <p className="muted">
          Settled: {RESOLUTION[claim.resolution]}
          {claim.resolution_note ? ` — ${claim.resolution_note}` : ''}
        </p>
      )}
      <details>
        <summary>
          {disputed ? 'See both accounts' : `Sources (${claim.claim_sources.length})`}
        </summary>
        <div className={disputed ? 'accounts' : ''}>
          {claim.claim_sources.map((s, i) => (
            <blockquote key={s.id}>
              {disputed && (
                <strong>
                  Account {i + 1}: {s.account.dateText || s.account.location || 'no date'}
                </strong>
              )}
              <p>“{s.excerpt}”</p>
            </blockquote>
          ))}
        </div>
      </details>

      {editor && mode === 'none' && (
        <div className="row wrap">
          {['contributor_reported', 'corroborated'].includes(claim.status) && (
            <button type="button" onClick={() => act('/approve', { version: claim.version })}>
              Approve
            </button>
          )}
          {claim.status !== 'approved' && claim.status !== 'excluded' && (
            <button type="button" onClick={() => setMode('resolve')}>
              Resolve
            </button>
          )}
          <button type="button" className="link" onClick={() => setMode('edit')}>
            Edit
          </button>
          {others.length > 0 && (
            <button type="button" className="link" onClick={() => setMode('merge')}>
              Merge a duplicate
            </button>
          )}
        </div>
      )}

      {mode === 'edit' && (
        <div className="card">
          <label htmlFor={`st-${claim.id}`}>Statement</label>
          <textarea
            id={`st-${claim.id}`}
            rows={2}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
          />
          <label htmlFor={`dt-${claim.id}`}>Date as people say it</label>
          <input
            id={`dt-${claim.id}`}
            value={dateText}
            onChange={(e) => setDateText(e.target.value)}
          />
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => act('', { statement, dateText, version: claim.version }, 'PATCH')}
            >
              Save
            </button>
            <button type="button" onClick={() => setMode('none')}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {mode === 'resolve' && (
        <fieldset className="card">
          <legend>How should the book handle this?</legend>
          {CLAIM_RESOLUTIONS.map((r) => (
            <div className="check" key={r}>
              <input
                type="radio"
                id={`${claim.id}-${r}`}
                name={`res-${claim.id}`}
                checked={resolution === r}
                onChange={() => setResolution(r)}
              />
              <label htmlFor={`${claim.id}-${r}`}>{RESOLUTION[r]}</label>
            </div>
          ))}
          {resolution === 'single_account' && (
            <select
              aria-label="Account to keep"
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
            >
              {claim.claim_sources.map((s, i) => (
                <option key={s.id} value={s.id}>
                  Account {i + 1}: {s.account.dateText || s.excerpt.slice(0, 40)}
                </option>
              ))}
            </select>
          )}
          {resolution === 'approximate' && (
            <input
              aria-label="Wider date"
              placeholder="e.g. late summer 2019"
              value={wider}
              onChange={(e) => setWider(e.target.value)}
            />
          )}
          <input
            aria-label="Note (who decided, why)"
            placeholder="Note: who decided, why"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() =>
                act('/resolve', {
                  resolution,
                  note,
                  version: claim.version,
                  ...(resolution === 'single_account' ? { keepSourceId: keep } : {}),
                  ...(resolution === 'approximate' ? { dateText: wider } : {}),
                })
              }
            >
              Save decision
            </button>
            <button type="button" onClick={() => setMode('none')}>
              Cancel
            </button>
          </div>
        </fieldset>
      )}

      {mode === 'merge' && (
        <div className="card">
          <label htmlFor={`mg-${claim.id}`}>Same event as</label>
          <select
            id={`mg-${claim.id}`}
            value={mergeWith}
            onChange={(e) => setMergeWith(e.target.value)}
          >
            <option value="">Choose…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.statement.slice(0, 80)}
              </option>
            ))}
          </select>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={!mergeWith}
              onClick={() => act('/merge', { otherClaimId: mergeWith, version: claim.version })}
            >
              Merge into this
            </button>
            <button type="button" onClick={() => setMode('none')}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
