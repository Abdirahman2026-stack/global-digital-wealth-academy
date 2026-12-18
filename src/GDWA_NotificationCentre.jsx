import React, { useCallback, useEffect, useMemo, useState } from 'react';

function dateLabel(value) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not set' : date.toLocaleString();
}

function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function alertLabel(type) {
  const labels = {
    deadline_passed: 'Application deadline passed',
    provider_recheck_due: 'Provider recheck overdue',
    provider_unconfirmed: 'Provider availability unconfirmed',
    verification_stale: 'Source verification stale',
    source_http_error: 'Official source returned an error',
    source_content_changed: 'Official source content changed',
    source_review_candidate: 'Possible application closure detected',
    source_fetch_failed: 'Official source could not be checked',
  };
  return labels[type] || 'Review required';
}

export default function NotificationCentre({ supabase, notify }) {
  const [alerts, setAlerts] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [opportunities, setOpportunities] = useState({});
  const [events, setEvents] = useState({});
  const [drafts, setDrafts] = useState({});
  const [filter, setFilter] = useState('open');
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const [expanded, setExpanded] = useState({});

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    try {
      const [alertResult, adminResult, opportunityResult, eventResult] = await Promise.all([
        supabase.from('opportunity_monitoring_alerts')
          .select('id,opportunity_id,alert_type,severity,detail,detected_at,due_at,resolved_at,status,assigned_to,acknowledged_at,acknowledged_by,resolution_note,updated_at')
          .order('detected_at', { ascending: false }).limit(150),
        supabase.from('profiles').select('id,full_name,name,display_name,email').eq('role', 'admin').order('created_at', { ascending: true }),
        supabase.from('opportunities').select('id,title,company,source_url,application_url'),
        supabase.from('opportunity_monitoring_alert_events')
          .select('id,alert_id,actor_id,action,note,previous_status,new_status,previous_assignee,new_assignee,created_at')
          .order('created_at', { ascending: false }).limit(300),
      ]);
      for (const result of [alertResult, adminResult, opportunityResult, eventResult]) {
        if (result.error) throw result.error;
      }
      setAlerts(alertResult.data || []);
      setAdmins(adminResult.data || []);
      setOpportunities(Object.fromEntries((opportunityResult.data || []).map((row) => [row.id, row])));
      const grouped = {};
      (eventResult.data || []).forEach((event) => {
        if (!grouped[event.alert_id]) grouped[event.alert_id] = [];
        grouped[event.alert_id].push(event);
      });
      setEvents(grouped);
      setDrafts(Object.fromEntries((alertResult.data || []).map((alert) => [alert.id, {
        status: alert.status || (alert.resolved_at ? 'resolved' : 'open'),
        assigned_to: alert.assigned_to || '',
        due_at: toLocalInput(alert.due_at),
        resolution_note: alert.resolution_note || '',
      }])));
    } catch (error) {
      notify('error', error.message || 'Could not load administrator notifications.');
    } finally {
      setLoading(false);
    }
  }, [supabase, notify]);

  useEffect(() => { load(); }, [load]);

  const visibleAlerts = useMemo(() => alerts.filter((alert) => {
    const status = alert.status || (alert.resolved_at ? 'resolved' : 'open');
    if (filter === 'open') return status !== 'resolved';
    if (filter === 'resolved') return status === 'resolved';
    return true;
  }), [alerts, filter]);

  function updateDraft(id, key, value) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
  }

  async function save(alert) {
    const draft = drafts[alert.id];
    if (!draft) return;
    if (draft.status === 'resolved' && !String(draft.resolution_note || '').trim()) {
      notify('error', 'Add a resolution note before closing this alert.');
      return;
    }
    setSavingId(alert.id);
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const actorId = authData?.user?.id;
      if (!actorId) throw new Error('Your administrator session could not be verified.');

      const previousStatus = alert.status || (alert.resolved_at ? 'resolved' : 'open');
      const previousAssignee = alert.assigned_to || null;
      const nextAssignee = draft.assigned_to || null;
      const now = new Date().toISOString();
      const payload = {
        status: draft.status,
        assigned_to: nextAssignee,
        due_at: draft.due_at ? new Date(draft.due_at).toISOString() : null,
        resolution_note: String(draft.resolution_note || '').trim() || null,
        acknowledged_at: draft.status === 'open' ? null : (alert.acknowledged_at || now),
        acknowledged_by: draft.status === 'open' ? null : (alert.acknowledged_by || actorId),
      };
      const { data: updated, error } = await supabase.from('opportunity_monitoring_alerts')
        .update(payload).eq('id', alert.id)
        .select('id,status,assigned_to,due_at,resolved_at,resolution_note,acknowledged_at,acknowledged_by')
        .maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error('No alert was updated. Check administrator permissions.');

      const auditRows = [];
      if (previousStatus !== updated.status) {
        auditRows.push({
          alert_id: alert.id, actor_id: actorId,
          action: updated.status === 'resolved' ? 'resolved' : updated.status === 'acknowledged' ? 'acknowledged' : 'status_changed',
          previous_status: previousStatus, new_status: updated.status,
          note: updated.status === 'resolved' ? payload.resolution_note : null,
        });
      }
      if (previousAssignee !== updated.assigned_to) {
        auditRows.push({
          alert_id: alert.id, actor_id: actorId, action: 'assigned',
          previous_assignee: previousAssignee, new_assignee: updated.assigned_to,
          note: 'Administrator assignment updated.',
        });
      }
      if (payload.resolution_note && payload.resolution_note !== (alert.resolution_note || '') && updated.status !== 'resolved') {
        auditRows.push({ alert_id: alert.id, actor_id: actorId, action: 'note_added', note: payload.resolution_note });
      }
      if (auditRows.length) {
        const { error: auditError } = await supabase.from('opportunity_monitoring_alert_events').insert(auditRows);
        if (auditError) throw auditError;
      }
      notify('success', updated.status === 'resolved' ? 'Alert resolved and recorded in the audit history.' : 'Alert workflow updated.');
      await load();
    } catch (error) {
      notify('error', error.message || 'Could not update this alert.');
    } finally {
      setSavingId(null);
    }
  }

  const counts = {
    open: alerts.filter((a) => (a.status || (a.resolved_at ? 'resolved' : 'open')) !== 'resolved').length,
    resolved: alerts.filter((a) => (a.status || (a.resolved_at ? 'resolved' : 'open')) === 'resolved').length,
    overdue: alerts.filter((a) => a.due_at && new Date(a.due_at).getTime() < Date.now() && (a.status || 'open') !== 'resolved').length,
  };

  return (
    <section className="gdwa-notification-centre">
      <div className="gdwa-notification-heading">
        <div>
          <div className="eyebrow dark">ADMINISTRATOR WORKFLOW</div>
          <h3>Notification &amp; alert centre</h3>
          <p>Assign responsibility, acknowledge monitoring signals, set review deadlines and document resolutions.</p>
        </div>
        <button type="button" className="gdwa-admin-secondary" onClick={load} disabled={loading || Boolean(savingId)}>
          {loading ? 'Refreshing…' : 'Refresh alerts'}
        </button>
      </div>

      <div className="gdwa-notification-stats">
        <div><strong>{counts.open}</strong><span>Open alerts</span></div>
        <div><strong>{counts.overdue}</strong><span>Past review deadline</span></div>
        <div><strong>{counts.resolved}</strong><span>Resolved</span></div>
      </div>

      <div className="gdwa-notification-filters" role="group" aria-label="Filter notifications">
        {['open', 'all', 'resolved'].map((value) => (
          <button key={value} type="button" className={filter === value ? 'selected' : ''} onClick={() => setFilter(value)}>
            {value === 'open' ? 'Open' : value === 'all' ? 'All alerts' : 'Resolved'}
          </button>
        ))}
      </div>

      {loading && !alerts.length ? <p>Loading administrator alerts…</p> : visibleAlerts.length ? (
        <div className="gdwa-notification-list">
          {visibleAlerts.map((alert) => {
            const draft = drafts[alert.id] || {};
            const opportunity = opportunities[alert.opportunity_id] || {};
            const status = alert.status || (alert.resolved_at ? 'resolved' : 'open');
            const overdue = alert.due_at && new Date(alert.due_at).getTime() < Date.now() && status !== 'resolved';
            const actorName = (id) => {
              const person = admins.find((admin) => admin.id === id);
              return person?.full_name || person?.name || person?.display_name || person?.email || 'Administrator';
            };
            return (
              <article className="gdwa-notification-card" key={alert.id}>
                <div className="gdwa-notification-card-top">
                  <div>
                    <span className={`gdwa-review-priority ${alert.severity === 'urgent' ? 'priority-0' : alert.severity === 'info' ? 'priority-2' : 'priority-1'}`}>{alertLabel(alert.alert_type)}</span>
                    <h4>{opportunity.title || 'Opportunity listing'}</h4>
                    <p>{alert.detail}</p>
                    <small>Detected {dateLabel(alert.detected_at)} · Updated {dateLabel(alert.updated_at)}</small>
                  </div>
                  <span className={`gdwa-notification-status status-${status}`}>{status.replaceAll('_', ' ')}</span>
                </div>
                <div className="gdwa-notification-links">
                  {opportunity.source_url && <a href={opportunity.source_url} target="_blank" rel="noreferrer">Official source ↗</a>}
                  {opportunity.application_url && <a href={opportunity.application_url} target="_blank" rel="noreferrer">Application page ↗</a>}
                </div>
                <div className="gdwa-notification-fields">
                  <label>Workflow status
                    <select value={draft.status || status} disabled={status === 'resolved'} onChange={(event) => updateDraft(alert.id, 'status', event.target.value)}>
                      <option value="open">Open</option>
                      <option value="acknowledged">Acknowledged</option>
                      <option value="in_review">In review</option>
                      <option value="resolved">Resolved</option>
                    </select>
                  </label>
                  <label>Assigned administrator
                    <select value={draft.assigned_to || ''} onChange={(event) => updateDraft(alert.id, 'assigned_to', event.target.value)}>
                      <option value="">Unassigned</option>
                      {admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.full_name || admin.name || admin.display_name || admin.email || 'Administrator'}</option>)}
                    </select>
                  </label>
                  <label>Review deadline
                    <input type="datetime-local" value={draft.due_at || ''} onChange={(event) => updateDraft(alert.id, 'due_at', event.target.value)} />
                  </label>
                  <label className="gdwa-notification-note">Resolution / review notes
                    <textarea rows="2" value={draft.resolution_note || ''} onChange={(event) => updateDraft(alert.id, 'resolution_note', event.target.value)} placeholder="Record the official-source finding, next action or resolution evidence." />
                  </label>
                </div>
                {alert.acknowledged_at && <small className="gdwa-notification-meta">Acknowledged {dateLabel(alert.acknowledged_at)} by {actorName(alert.acknowledged_by)}</small>}
                {alert.resolved_at && <small className="gdwa-notification-meta">Resolved {dateLabel(alert.resolved_at)} · {alert.resolution_note || 'No resolution note.'}</small>}
                <div className="gdwa-notification-actions">
                  {status === 'open' && <button type="button" className="gdwa-admin-secondary" disabled={Boolean(savingId)} onClick={() => { updateDraft(alert.id, 'status', 'acknowledged'); setTimeout(() => {}, 0); }}>Acknowledge</button>}
                  <button type="button" className="gold" disabled={Boolean(savingId)} onClick={() => save(alert)}>{savingId === alert.id ? 'Saving…' : 'Save workflow'}</button>
                  <button type="button" className="gdwa-admin-secondary" onClick={() => setExpanded((current) => ({ ...current, [alert.id]: !current[alert.id] }))}>
                    {expanded[alert.id] ? 'Hide history' : 'View history'}
                  </button>
                </div>
                {expanded[alert.id] && (
                  <div className="gdwa-notification-history">
                    <strong>Audit history</strong>
                    {(events[alert.id] || []).length ? (events[alert.id] || []).map((event) => (
                      <p key={event.id}><b>{event.action.replaceAll('_', ' ')}</b> · {dateLabel(event.created_at)} · {actorName(event.actor_id)}{event.note ? ` — ${event.note}` : ''}</p>
                    )) : <p>No workflow events have been recorded yet.</p>}
                  </div>
                )}
                {overdue && <span className="gdwa-notification-overdue">Review deadline passed — follow up with the assigned administrator.</span>}
              </article>
            );
          })}
        </div>
      ) : <p className="gdwa-review-clear">No alerts in this view.</p>}

      <p className="gdwa-admin-footnote">Automated signals are advisory. Closing an alert records an administrator's review; it does not change the opportunity's publication, verification or provider status. Email, SMS and WhatsApp delivery are not configured in this release.</p>
    </section>
  );
}
