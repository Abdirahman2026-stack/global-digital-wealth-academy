import React, { useCallback, useEffect, useMemo, useState } from 'react';

const EMPTY_REVIEW = {
  verification_status: 'unverified',
  provider_status: 'unknown',
  deadline_timezone: 'Africa/Nairobi',
  next_review_at: '',
  evidence_url: '',
  evidence_note: '',
  unpublish: false,
};

function localDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function dateLabel(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString();
}

function providerLabel(value) {
  return ({
    accepting: 'Accepting applications',
    closed: 'Closed',
    withdrawn: 'Withdrawn',
    inaccessible: 'Source inaccessible',
    conflicting: 'Conflicting information',
    unknown: 'Not confirmed',
  })[value] || 'Not confirmed';
}

export default function GDWAOpportunityVerificationDesk({ supabase }) {
  const [opportunities, setOpportunities] = useState([]);
  const [events, setEvents] = useState([]);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(EMPTY_REVIEW);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');
    const [opportunityResult, eventResult] = await Promise.all([
      supabase.from('opportunities')
        .select('id,title,company,is_published,verification_status,provider_status,source_url,application_url,deadline,deadline_timezone,verified_at,provider_checked_at,next_review_at,archived_at')
        .order('deadline', { ascending: true, nullsFirst: false })
        .limit(300),
      supabase.from('opportunity_verification_events')
        .select('id,opportunity_id,reviewer_id,reviewed_at,previous_verification_status,new_verification_status,provider_status,evidence_url,evidence_note,action,deadline_timezone')
        .order('reviewed_at', { ascending: false })
        .limit(100),
    ]);
    if (opportunityResult.error || eventResult.error) {
      const problem = opportunityResult.error || eventResult.error;
      setError(problem.message || 'Could not load verification records. Confirm that the verification migration has been applied.');
      setLoading(false);
      return;
    }
    setOpportunities(opportunityResult.data || []);
    setEvents(eventResult.data || []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = opportunities.filter((row) => !row.archived_at);
    if (!term) return rows;
    return rows.filter((row) => [row.title, row.company, row.verification_status, row.provider_status]
      .filter(Boolean).join(' ').toLowerCase().includes(term));
  }, [opportunities, search]);

  const counts = useMemo(() => ({
    needsReview: opportunities.filter((row) => !row.archived_at && (
      row.verification_status !== 'verified' ||
      !row.provider_checked_at ||
      Date.now() - new Date(row.provider_checked_at).getTime() > 30 * 86400000 ||
      (row.next_review_at && new Date(row.next_review_at).getTime() <= Date.now())
    )).length,
    published: opportunities.filter((row) => row.is_published && !row.archived_at).length,
    // Count only active records; archived records must not inflate the live quality-control metric.
    inaccessible: opportunities.filter((row) => !row.archived_at && (row.provider_status === 'inaccessible' || row.provider_status === 'conflicting')).length,
  }), [opportunities]);

  function openReview(row) {
    setSelected(row);
    setDraft({
      verification_status: row.verification_status || 'unverified',
      provider_status: row.provider_status || 'unknown',
      deadline_timezone: row.deadline_timezone || 'Africa/Nairobi',
      next_review_at: localDateTime(row.next_review_at),
      evidence_url: row.source_url || '',
      evidence_note: '',
      unpublish: false,
    });
    setError('');
    setNotice('');
  }

  async function saveReview(event) {
    event.preventDefault();
    if (!selected || !supabase) return;
    if (draft.evidence_url && !/^https:\/\//i.test(draft.evidence_url.trim())) {
      setError('Evidence URL must use HTTPS.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    const action = draft.unpublish ? 'suspended'
      : draft.verification_status === 'verified' ? 'verified'
      : draft.verification_status === 'expired' ? 'suspended'
      : draft.verification_status === 'rejected' ? 'suspended'
      : 'reviewed';
    const nextReview = draft.next_review_at ? new Date(draft.next_review_at).toISOString() : null;
    try {
      const { error: saveError } = await supabase.rpc('record_opportunity_verification_review', {
        p_opportunity_id: selected.id,
        p_verification_status: draft.verification_status,
        p_provider_status: draft.provider_status,
        p_deadline_timezone: draft.deadline_timezone.trim() || null,
        p_next_review_at: nextReview,
        p_evidence_url: draft.evidence_url.trim() || null,
        p_evidence_note: draft.evidence_note.trim(),
        p_action: action,
        p_unpublish: draft.unpublish || draft.provider_status === 'closed' || draft.provider_status === 'withdrawn' || draft.verification_status === 'rejected' || draft.verification_status === 'expired',
      });
      if (saveError) {
        setError(saveError.message || 'Could not save this review. Please check administrator permissions and try again.');
        return;
      }
      setNotice('Verification review saved and recorded in the audit history.');
      setSelected(null);
      await load();
    } catch (saveException) {
      setError(saveException?.message || 'The save request could not be completed. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="gdwa-verification-desk">
      <div className="gdwa-verification-intro">
        <div>
          <div className="eyebrow dark">PROVIDER SOURCE QUALITY CONTROL</div>
          <h3>Opportunity Verification Desk</h3>
          <p>Record what the provider actually confirms. GDWA does not treat an inaccessible page as proof that an opportunity is closed or open.</p>
        </div>
        <button type="button" className="gdwa-admin-secondary" onClick={load} disabled={loading || saving}>Refresh records</button>
      </div>

      <div className="gdwa-verification-stats">
        <div><strong>{counts.needsReview}</strong><span>Need review</span></div>
        <div><strong>{counts.published}</strong><span>Published</span></div>
        <div><strong>{counts.inaccessible}</strong><span>Inaccessible / conflicting</span></div>
        <div><strong>{events.length}</strong><span>Recent review events</span></div>
      </div>

      {notice && <div className="gdwa-admin-notice" role="status">{notice}</div>}
      {error && <div className="gdwa-admin-notice" role="alert">{error}</div>}

      <label className="gdwa-admin-search">
        Find an opportunity
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, provider or status…" />
      </label>

      {loading ? <p>Loading verification records…</p> : (
        <div className="gdwa-verification-layout">
          <div className="gdwa-verification-list">
            {filtered.map((row) => (
              <article className="gdwa-verification-card" key={row.id}>
                <div className="gdwa-verification-card-head">
                  <div>
                    <strong>{row.title}</strong>
                    <small>{row.company || 'Provider not recorded'} · {row.is_published ? 'Published' : 'Not published'}</small>
                  </div>
                  <span className={row.verification_status === 'verified' && row.provider_status === 'accepting' ? 'gdwa-verification-pill good' : 'gdwa-verification-pill warn'}>
                    {row.verification_status || 'unverified'}
                  </span>
                </div>
                <p>Provider status: <b>{providerLabel(row.provider_status)}</b></p>
                <small>Last provider check: {dateLabel(row.provider_checked_at || row.verified_at)}</small>
                <small>Next review: {dateLabel(row.next_review_at)}</small>
                <small>Deadline: {dateLabel(row.deadline)}{row.deadline_timezone ? ' · ' + row.deadline_timezone : ''}</small>
                <div className="gdwa-verification-links">
                  {row.source_url && <a href={row.source_url} target="_blank" rel="noreferrer">Official source ↗</a>}
                  {row.application_url && <a href={row.application_url} target="_blank" rel="noreferrer">Application page ↗</a>}
                  <button type="button" onClick={() => openReview(row)}>Record provider check</button>
                </div>
              </article>
            ))}
            {!filtered.length && <p className="gdwa-admin-notice">No opportunities match this search.</p>}
          </div>

          <aside className="gdwa-verification-history">
            <h4>Recent verification history</h4>
            {events.length ? events.slice(0, 25).map((event) => (
              <article key={event.id}>
                <strong>{opportunities.find((row) => row.id === event.opportunity_id)?.title || 'Opportunity record'}</strong>
                <small>{dateLabel(event.reviewed_at)} · {event.action}</small>
                <small>{event.previous_verification_status || 'new'} → {event.new_verification_status} · {providerLabel(event.provider_status)}</small>
                <p>{event.evidence_note}</p>
                {event.evidence_url && <a href={event.evidence_url} target="_blank" rel="noreferrer">Evidence ↗</a>}
              </article>
            )) : <p>No verification events have been recorded yet.</p>}
          </aside>
        </div>
      )}

      {selected && (
        <div className="gdwa-verification-modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !saving) setSelected(null); }}>
          <form className="gdwa-verification-modal" onSubmit={saveReview}>
            <div className="gdwa-verification-modal-head">
              <div><div className="eyebrow dark">ADMINISTRATOR REVIEW</div><h4>{selected.title}</h4><small>“Verified” means GDWA reviewed the source; provider availability is recorded separately below.</small></div>
              <button type="button" className="gdwa-admin-textbtn" onClick={() => setSelected(null)} disabled={saving}>Close</button>
            </div>
            {error && <div className="gdwa-admin-notice" role="alert">{error}</div>}
            <label>GDWA verification status
              <select value={draft.verification_status} onChange={(event) => setDraft({ ...draft, verification_status: event.target.value })}>
                <option value="verified">Verified</option>
                <option value="unverified">Unverified / needs confirmation</option>
                <option value="expired">Expired / closed</option>
                <option value="rejected">Rejected / unsafe</option>
              </select>
            </label>
            <label>Provider-reported status
              <select value={draft.provider_status} onChange={(event) => setDraft({ ...draft, provider_status: event.target.value })}>
                <option value="unknown">Unable to confirm / not checked</option>
                <option value="accepting">Accepting applications</option>
                <option value="closed">Closed</option>
                <option value="withdrawn">Withdrawn by provider</option>
                <option value="inaccessible">Official source inaccessible</option>
                <option value="conflicting">Conflicting source information</option>
              </select>
            </label>
            <label>Deadline timezone (IANA format preferred)
              <input value={draft.deadline_timezone} onChange={(event) => setDraft({ ...draft, deadline_timezone: event.target.value })} placeholder="Africa/Nairobi" />
            </label>
            <label>Next review date and time
              <input type="datetime-local" value={draft.next_review_at} onChange={(event) => setDraft({ ...draft, next_review_at: event.target.value })} />
            </label>
            <label>Evidence URL
              <input type="url" value={draft.evidence_url} onChange={(event) => setDraft({ ...draft, evidence_url: event.target.value })} placeholder="https://official-provider.example/…" />
            </label>
            <label>Verification notes *
              <textarea required minLength="8" rows="4" value={draft.evidence_note} onChange={(event) => setDraft({ ...draft, evidence_note: event.target.value })} placeholder="State exactly what the provider source confirmed, what could not be verified and the date checked." />
            </label>
            <label className="gdwa-source-confirm">
              <input type="checkbox" checked={draft.unpublish} onChange={(event) => setDraft({ ...draft, unpublish: event.target.checked })} />
              <span>Unpublish this opportunity as part of this review. Closed, withdrawn, expired and rejected listings are unpublished automatically.</span>
            </label>
            <div className="gdwa-admin-actions">
              <button type="submit" className="gold" disabled={saving}>{saving ? 'Saving review…' : 'Save review and audit record'}</button>
              <button type="button" className="gdwa-admin-secondary" onClick={() => setSelected(null)} disabled={saving}>Cancel</button>
            </div>
            <p className="gdwa-admin-footnote">Saving updates the listing and writes its verification evidence in one database transaction. It does not change the deadline itself.</p>
          </form>
        </div>
      )}
    </section>
  );
}
