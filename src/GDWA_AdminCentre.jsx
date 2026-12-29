import React, { useCallback, useEffect, useMemo, useState } from 'react';
import NotificationCentre from './GDWA_NotificationCentre';
import GDWARevenueCentre from './GDWA_RevenueCentre';

const APPLICATION_STATUSES = ['submitted', 'reviewing', 'approved', 'rejected'];

const EMPTY_FORM = {
  title: '',
  company: '',
  category: '',
  country: 'Worldwide',
  description: '',
  application_url: '',
  deadline: '',
  verification_status: 'unverified',
  provider_status: 'unknown',
  source_url: '',
  eligibility_notes: '',
  fee_notes: '',
  verification_notes: '',
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function isSecureHttpUrl(value) {
  if (!value) return false;
  try {
    const parsed = new URL(String(value).trim());
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function opportunityReviewState(row) {
  if (row?.verification_status === 'rejected') return 'rejected';
  if (row?.verification_status === 'expired') return 'expired';
  if (row?.deadline) {
    const raw = String(row.deadline);
    const deadline = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + 'T23:59:59') : new Date(raw);
    if (!Number.isNaN(deadline.getTime()) && deadline.getTime() < Date.now()) return 'expired';
  }
  const providerStatus = String(row?.provider_status || 'unknown').toLowerCase();
  if (providerStatus === 'closed' || providerStatus === 'not_accepting') return 'provider_closed';
  if (providerStatus === 'paused') return 'provider_paused';
  // Keep GDWA verification status distinct from live provider availability.
  // Unverified drafts must remain visible in the Unverified count even when
  // provider availability is also unknown.
  if (row?.verification_status === 'unverified') return 'unverified';
  if (providerStatus !== 'accepting') return 'provider_unconfirmed';
  const nextReviewAt = row?.next_review_at ? new Date(row.next_review_at) : null;
  if (nextReviewAt && !Number.isNaN(nextReviewAt.getTime()) && nextReviewAt.getTime() <= Date.now()) return 'provider_recheck';
  if (row?.verification_status === 'verified') {
    const verifiedAt = row?.verified_at ? new Date(row.verified_at) : null;
    if (!verifiedAt || Number.isNaN(verifiedAt.getTime()) || Date.now() - verifiedAt.getTime() > 30 * 24 * 60 * 60 * 1000) return 'recheck';
    return 'verified';
  }
  return 'unverified';
}

function opportunityReviewReason(row) {
  const state = opportunityReviewState(row);
  if (state === 'expired') return { priority: 0, label: 'Expired or deadline passed', detail: 'Confirm the provider status, then close or update the listing.' };
  if (state === 'rejected') return { priority: 0, label: 'Rejected / unsafe', detail: 'Keep unpublished while the concern is unresolved.' };
  if (state === 'provider_closed') return { priority: 0, label: 'Provider closed / not accepting', detail: 'Confirm the provider status and close or update the listing.' };
  if (state === 'provider_paused') return { priority: 0, label: 'Provider temporarily paused', detail: 'Recheck the provider before reopening applications.' };
  if (state === 'provider_unconfirmed') return { priority: 1, label: 'Provider availability unconfirmed', detail: 'Check the official provider page and record the current application status.' };
  if (state === 'provider_recheck') return { priority: 1, label: 'Provider status check overdue', detail: 'The scheduled provider recheck date has passed. Revisit the official source and record the result.' };
  if (state === 'recheck') return { priority: 1, label: '30-day verification review due', detail: 'Revisit the official provider source and refresh the check date.' };
  if (!row?.source_url) return { priority: 2, label: 'Official source URL missing', detail: 'Add a credible provider source before treating this listing as verified.' };
  if (state === 'unverified') return { priority: 3, label: 'Not yet verified', detail: 'Review eligibility, fees, provider identity and application route.' };
  return null;
}

function opportunityClosingSoon(row) {
  if (!row?.deadline || opportunityReviewState(row) !== 'verified') return null;
  const raw = String(row.deadline);
  const parsed = /^\\d{4}-\\d{2}-\\d{2}$/.test(raw)
    ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)))
    : new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const deadlineDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const today = new Date();
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysLeft = Math.round((deadlineDay.getTime() - todayDay.getTime()) / 86400000);
  if (daysLeft < 0 || daysLeft > 7) return null;
  if (daysLeft <= 1) return { daysLeft, label: daysLeft === 0 ? 'Closes today' : '1 day left', priority: 0 };
  if (daysLeft <= 3) return { daysLeft, label: 'Closing within 3 days', priority: 1 };
  return { daysLeft, label: 'Closing within 7 days', priority: 2 };
}

function displayName(profile) {
  return profile?.full_name || profile?.name || profile?.display_name || 'GDWA member';
}

function statusLabel(value) {
  return String(value || 'submitted').replaceAll('_', ' ');
}

export default function AdminCentre({ supabase }) {
  const [activeTab, setActiveTab] = useState('opportunities');
  const [opportunities, setOpportunities] = useState([]);
  const [verificationEvents, setVerificationEvents] = useState([]);
  const [monitoringAlerts, setMonitoringAlerts] = useState([]);
  const [sourceChecks, setSourceChecks] = useState([]);
  const [applications, setApplications] = useState([]);
  const [applicationEvents, setApplicationEvents] = useState([]);
  const [members, setMembers] = useState([]);
  const [discoverySources, setDiscoverySources] = useState([]);
  const [trustedDirectory, setTrustedDirectory] = useState([]);
  const [discoveryCandidates, setDiscoveryCandidates] = useState([]);
  const [discoveryRunning, setDiscoveryRunning] = useState(false);
  const [sourceForm, setSourceForm] = useState({ name: '', feed_url: '', pillars: 'Freelancing & Remote Work', country_scope: 'Worldwide', cadence_hours: 24 });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [sourceReviewConfirmed, setSourceReviewConfirmed] = useState(false);
  const [providerReviewConfirmed, setProviderReviewConfirmed] = useState(false);
  const [search, setSearch] = useState('');
  const [decisionNotes, setDecisionNotes] = useState({});
  const [, refreshReviewStatus] = useState(0);

  useEffect(() => { const timer = setInterval(() => refreshReviewStatus((value) => value + 1), 60000); return () => clearInterval(timer); }, []);

  const notifyError = (message) => {
    setError(message || 'The requested action could not be completed.');
    setNotice('');
  };

  const notifySuccess = (message) => {
    setNotice(message);
    setError('');
  };

  const notifyNotification = useCallback((type, message) => {
    if (type === 'error') { setError(message); setNotice(''); }
    else { setNotice(message); setError(''); }
  }, []);

  const loadOpportunities = useCallback(async () => {
    if (!supabase) return;
    const { data, error: requestError } = await supabase
      .from('opportunities')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (requestError) throw requestError;
    const rows = data || [];
    setOpportunities(rows);
    const { data: events, error: eventError } = await supabase
      .from('opportunity_verification_events')
      .select('id,opportunity_id,reviewed_at,provider_status,new_verification_status,action,evidence_note,evidence_url')
      .order('reviewed_at', { ascending: false })
      .limit(20);
    if (eventError) throw eventError;
    const titles = new Map(rows.map((row) => [row.id, row.title]));
    setVerificationEvents((events || []).map((event) => ({
      ...event,
      opportunity_title: titles.get(event.opportunity_id) || 'Opportunity listing',
    })));
    const { data: alerts, error: alertError } = await supabase
      .from('opportunity_monitoring_alerts')
      .select('id,opportunity_id,alert_type,severity,detail,detected_at,due_at')
      .is('resolved_at', null)
      .order('detected_at', { ascending: false })
      .limit(50);
    if (alertError) throw alertError;
    setMonitoringAlerts((alerts || []).map((alert) => ({
      ...alert,
      opportunity_title: titles.get(alert.opportunity_id) || 'Opportunity listing',
    })));
    const { data: checks, error: checksError } = await supabase
      .from('opportunity_source_checks')
      .select('id,opportunity_id,source_kind,checked_url,checked_at,http_status,source_signal,signal_detail,changed_since_last_check,duration_ms')
      .order('checked_at', { ascending: false })
      .limit(30);
    if (checksError) throw checksError;
    setSourceChecks((checks || []).map((check) => ({
      ...check,
      opportunity_title: titles.get(check.opportunity_id) || 'Opportunity listing',
    })));
  }, [supabase]);

  const loadApplications = useCallback(async () => {
    if (!supabase) return;

    const { data, error: requestError } = await supabase
      .from('opportunity_applications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);

    if (requestError) throw requestError;

    const applicationRows = data || [];
    const applicationIds = applicationRows.map((row) => row.id).filter(Boolean);
    if (applicationIds.length) {
      const { data: history, error: historyError } = await supabase.from('opportunity_application_events').select('id,application_id,event_type,previous_status,new_status,note,created_at').in('application_id', applicationIds).order('created_at', { ascending: false });
      if (historyError) throw historyError;
      setApplicationEvents(history || []);
    } else setApplicationEvents([]);
    const userIds = [...new Set(applicationRows.map((row) => row.user_id).filter(Boolean))];
    const opportunityIds = [...new Set(applicationRows.map((row) => row.opportunity_id).filter(Boolean))];

    let profileRows = [];
    let opportunityRows = [];

    if (userIds.length) {
      const { data: profiles, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .in('id', userIds);

      if (profileError) throw profileError;
      profileRows = profiles || [];
    }

    if (opportunityIds.length) {
      const { data: listings, error: listingError } = await supabase
        .from('opportunities')
        .select('id,title,category')
        .in('id', opportunityIds);

      if (listingError) throw listingError;
      opportunityRows = listings || [];
    }

    const profileMap = new Map(profileRows.map((row) => [row.id, row]));
    const opportunityMap = new Map(opportunityRows.map((row) => [row.id, row]));

    setApplications(applicationRows.map((row) => ({
      ...row,
      member_profile: profileMap.get(row.user_id) || null,
      opportunity: opportunityMap.get(row.opportunity_id) || null,
    })));
  }, [supabase]);

  const loadDiscovery = useCallback(async () => {
    if (!supabase) return;
    const [{ data: sources, error: sourceError }, { data: candidates, error: candidateError }, { data: directory, error: directoryError }] = await Promise.all([supabase.from('gdwa_discovery_sources').select('*').order('created_at', { ascending: false }).limit(100), supabase.from('gdwa_discovered_candidates').select('*').order('last_seen_at', { ascending: false }).limit(200), supabase.from('gdwa_trusted_source_directory').select('*').order('category').order('name')]);
    if (sourceError) throw sourceError; if (candidateError) throw candidateError; if (directoryError) throw directoryError;
    setDiscoverySources(sources || []); setDiscoveryCandidates(candidates || []); setTrustedDirectory(directory || []);
  }, [supabase]);

  const loadMembers = useCallback(async () => {
    if (!supabase) return;
    const { data, error: requestError } = await supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);

    if (requestError) throw requestError;
    setMembers(data || []);
  }, [supabase]);

  const refreshActiveTab = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (activeTab === 'opportunities') await loadOpportunities();
      if (activeTab === 'applications') await loadApplications();
      if (activeTab === 'members') await loadMembers();
      if (activeTab === 'discovery') await loadDiscovery();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [activeTab, loadApplications, loadMembers, loadOpportunities, loadDiscovery]);

  useEffect(() => {
    refreshActiveTab();
  }, [refreshActiveTab]);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setSourceReviewConfirmed(false);
    setProviderReviewConfirmed(false);
  }

  function editOpportunity(row) {
    setEditingId(row.id);
    setSourceReviewConfirmed(false);
    setProviderReviewConfirmed(false);
    setForm({
      title: row.title || '',
      company: row.company || '',
      category: row.category || '',
      country: row.country || 'Worldwide',
      description: row.description || '',
      application_url: row.application_url || row.apply_url || row.url || '',
      deadline: row.deadline ? String(row.deadline).slice(0, 10) : '',
      verification_status: row.verification_status || 'unverified',
      provider_status: row.provider_status || 'unknown',
      source_url: row.source_url || '',
      eligibility_notes: row.eligibility_notes || '',
      fee_notes: row.fee_notes || '',
      verification_notes: row.verification_notes || '',
    });
    setNotice('');
    setError('');
    window.scrollTo({ top: document.querySelector('.gdwa-admin')?.offsetTop || 0, behavior: 'smooth' });
  }

  async function saveOpportunity(event) {
    event.preventDefault();
    if (!supabase) return notifyError('The Supabase connection is not available.');
    if (!form.title.trim() || !form.description.trim()) {
      return notifyError('Please enter an opportunity title and description.');
    }

    const sourceUrl = form.source_url.trim();
    const applicationUrl = form.application_url.trim();
    const existingListing = editingId ? opportunities.find((row) => row.id === editingId) : null;
    const existingIsPublished = existingListing?.is_published === true || existingListing?.status === 'published';
    const providerStatusChanged = (existingListing?.provider_status || 'unknown') !== (form.provider_status || 'unknown');
    if ((providerStatusChanged || (!existingListing && form.provider_status !== 'unknown')) && !providerReviewConfirmed) {
      return notifyError('Confirm that you checked the official provider page before recording its application status.');
    }

    if (form.verification_status === 'verified' && !sourceUrl) {
      return notifyError('Add the official provider source URL before marking this listing as verified.');
    }
    const sourceDetailsChanged = Boolean(existingListing) && (
      (existingListing.source_url || '') !== sourceUrl
      || (existingListing.application_url || '') !== applicationUrl
    );
    const needsFreshSourceReview = form.verification_status === 'verified'
      && (!existingListing || existingListing.verification_status !== 'verified' || sourceDetailsChanged);
    if (needsFreshSourceReview && !sourceReviewConfirmed) {
      return notifyError('Confirm that you have opened and checked the official provider source before marking this listing as verified.');
    }
    if (sourceUrl && !isSecureHttpUrl(sourceUrl)) {
      return notifyError('The official source URL must be a valid HTTPS link.');
    }
    if (applicationUrl && !isSecureHttpUrl(applicationUrl)) {
      return notifyError('The application URL must be a valid HTTPS link.');
    }
    if (existingIsPublished && (!sourceUrl || !applicationUrl)) {
      return notifyError('This published listing must retain both its official source link and application link.');
    }

    setSaving(true);
    setNotice('');
    setError('');

    const payload = {
      title: form.title.trim(),
      company: form.company.trim() || null,
      category: form.category.trim() || null,
      country: form.country.trim() || null,
      description: form.description.trim(),
      application_url: form.application_url.trim() || null,
      deadline: form.deadline || null,
      verification_status: form.verification_status || 'unverified',
      provider_status: form.provider_status || 'unknown',
      provider_checked_at: providerReviewConfirmed ? new Date().toISOString() : existingListing?.provider_checked_at || null,
      next_review_at: providerReviewConfirmed ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : existingListing?.next_review_at || null,
      source_url: form.source_url.trim() || null,
      eligibility_notes: form.eligibility_notes.trim() || null,
      fee_notes: form.fee_notes.trim() || null,
      verification_notes: form.verification_notes.trim() || null,
      verified_at: form.verification_status !== 'verified'
        ? null
        : needsFreshSourceReview
          ? new Date().toISOString()
          : existingListing?.verified_at || null,
    };

    try {
      let request;
      if (editingId) {
        request = await supabase.from('opportunities').update(payload).eq('id', editingId).select('id').maybeSingle();
      } else {
        request = await supabase.from('opportunities').insert(payload).select('id').single();
      }

      if (request.error) throw request.error;
      const savedId = request.data?.id || editingId;
      if (savedId && (providerReviewConfirmed || needsFreshSourceReview)) {
        const { data: authData } = await supabase.auth.getUser();
        const eventProviderStatus = ({ not_accepting: 'closed', paused: 'conflicting' })[payload.provider_status] || payload.provider_status;
        const { error: auditError } = await supabase.from('opportunity_verification_events').insert({
          opportunity_id: savedId,
          reviewer_id: authData?.user?.id || null,
          previous_verification_status: existingListing?.verification_status || null,
          new_verification_status: payload.verification_status,
          provider_status: eventProviderStatus,
          source_url: payload.source_url,
          application_url: payload.application_url,
          deadline_snapshot: payload.deadline,
          deadline_timezone: existingListing?.deadline_timezone || null,
          evidence_url: payload.source_url,
          evidence_note: payload.verification_notes || 'Administrator confirmed a manual provider/source review.',
          action: needsFreshSourceReview ? 'verified' : 'reviewed',
        });
        if (auditError) console.warn('GDWA verification audit could not be recorded:', auditError.message);
      }
      resetForm();
      notifySuccess(editingId ? 'Opportunity details updated.' : 'Opportunity created successfully.');
      await loadOpportunities();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function setOpportunityPublished(row, published) {
    if (!supabase) return;
    if (published && (!isSecureHttpUrl(row.source_url) || !isSecureHttpUrl(row.application_url))) {
      return notifyError('Before publishing, add valid HTTPS links for both the official source and the application page.');
    }
    setSaving(true);
    setError('');
    setNotice('');

    try {
      // The GDWA opportunity register uses the is_published flag for publication.
      const { error: requestError } = await supabase
        .from('opportunities')
        .update({ is_published: published })
        .eq('id', row.id);

      if (requestError) throw requestError;
      notifySuccess(published ? 'Opportunity published.' : 'Opportunity moved to draft.');
      await loadOpportunities();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteOpportunity(row) {
    const confirmed = window.confirm(`Delete "${row.title || 'this opportunity'}"? This cannot be undone.`);
    if (!confirmed) return;

    setSaving(true);
    setError('');
    setNotice('');

    try {
      const { error: requestError } = await supabase
        .from('opportunities')
        .delete()
        .eq('id', row.id);

      if (requestError) throw requestError;
      notifySuccess('Opportunity deleted.');
      await loadOpportunities();
      if (editingId === row.id) resetForm();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setSaving(false);
    }
  }


  async function addDiscoverySource(event) {
    event.preventDefault();
    if (!sourceForm.name.trim() || !isSecureHttpUrl(sourceForm.feed_url)) return notifyError('Enter a source name and a valid HTTPS RSS or Atom feed URL.');
    setSaving(true);
    try {
      const { error: requestError } = await supabase.from('gdwa_discovery_sources').insert({ name: sourceForm.name.trim(), feed_url: sourceForm.feed_url.trim(), source_type: 'rss', pillars: [sourceForm.pillars], country_scope: sourceForm.country_scope.trim() || 'Worldwide', cadence_hours: Number(sourceForm.cadence_hours) || 24, enabled: true });
      if (requestError) throw requestError;
      setSourceForm({ name: '', feed_url: '', pillars: 'Freelancing & Remote Work', country_scope: 'Worldwide', cadence_hours: 24 });
      notifySuccess('Trusted feed source added and enabled. Its first scan can now run.'); await loadDiscovery();
    } catch (requestError) { notifyError(requestError.message); } finally { setSaving(false); }
  }
  async function toggleDiscoverySource(source) {
    setSaving(true);
    try {
      const { error: requestError } = await supabase.from('gdwa_discovery_sources').update({ enabled: !source.enabled, updated_at: new Date().toISOString() }).eq('id', source.id);
      if (requestError) throw requestError;
      notifySuccess(source.enabled ? 'Discovery source paused.' : 'Discovery source enabled.'); await loadDiscovery();
    } catch (requestError) { notifyError(requestError.message); } finally { setSaving(false); }
  }
  async function runDiscovery() {
    setDiscoveryRunning(true); setError(''); setNotice('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('gdwa-opportunity-discovery', { body: {} });
      if (invokeError) throw invokeError; if (data?.error) throw new Error(data.error);
      notifySuccess('Discovery run completed: ' + (data.sources_checked || 0) + ' sources checked, ' + (data.candidates_created_or_refreshed || 0) + ' candidates created or refreshed.');
      await loadDiscovery();
    } catch (requestError) { notifyError(requestError.message || 'Discovery could not be completed.'); } finally { setDiscoveryRunning(false); }
  }
  async function createDraftFromCandidate(candidate) {
    if (candidate.status === 'draft_created' || candidate.created_opportunity_id) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const slug = (candidate.title || 'discovered-opportunity').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) + '-' + candidate.id.slice(0, 8);
      const description = (candidate.summary || 'Opportunity discovered from a monitored feed. Review the official source and complete eligibility and fee checks before publication.') + '\n\nGDWA discovery note: This is an automatically collected candidate, not a verified or confirmed open opportunity.';
      const qualityNote = 'Automated quality flags: ' + ((candidate.quality_flags || []).join(', ') || 'none recorded') + '. Automated score: ' + (candidate.quality_score ?? 'not scored') + '/100. Confirm all details manually.';
      const { data: listing, error: insertError } = await supabase.from('opportunities').insert({ title: candidate.title, slug, company: null, category: candidate.category || 'Global Careers & Employment', country: candidate.country || 'Worldwide', description, deadline: candidate.deadline || null, eligibility_notes: 'Location: ' + (candidate.location_text || candidate.country || 'Not extracted') + '. Work mode: ' + (candidate.work_mode || 'Not specified') + '. Eligibility screening: ' + String(candidate.eligibility_flag || 'not assessed').replaceAll('_',' ') + '. ' + qualityNote, source_url: candidate.source_url, application_url: candidate.application_url || candidate.source_url, verification_status: 'unverified', provider_status: 'unknown', is_published: false, verification_notes: 'Discovered automatically from feed: ' + (candidate.provider || 'source not recorded') + '. Review actual employer/provider identity, eligibility, fees, deadline and direct application route before publication. ' + qualityNote + ' Evidence: ' + (candidate.evidence || 'Feed item only.') }).select('id').single();
      if (insertError) throw insertError;
      const user = await supabase.auth.getUser();
      const { error: updateError } = await supabase.from('gdwa_discovered_candidates').update({ status: 'draft_created', created_opportunity_id: listing.id, reviewed_at: new Date().toISOString(), reviewed_by: user.data.user?.id || null, review_note: 'Converted to an unpublished opportunity draft for administrator verification.' }).eq('id', candidate.id);
      if (updateError) throw updateError;
      await supabase.from('gdwa_discovery_events').insert({ candidate_id: candidate.id, event_type: 'draft_created', note: 'Created unpublished opportunity draft ' + listing.id + '.' });
      notifySuccess('Candidate converted to an unpublished opportunity draft. It is not visible to members.');
      await Promise.all([loadDiscovery(), loadOpportunities()]);
    } catch (requestError) { notifyError(requestError.message); } finally { setSaving(false); }
  }
  async function rejectDiscoveryCandidate(candidate) {
    const note = window.prompt('Reason for rejecting this discovered candidate (required):');
    if (!note || !note.trim()) return;
    setSaving(true);
    try {
      const user = await supabase.auth.getUser();
      const { error: requestError } = await supabase.from('gdwa_discovered_candidates').update({ status: 'rejected', reviewed_at: new Date().toISOString(), reviewed_by: user.data.user?.id || null, review_note: note.trim() }).eq('id', candidate.id);
      if (requestError) throw requestError;
      await supabase.from('gdwa_discovery_events').insert({ candidate_id: candidate.id, event_type: 'rejected', note: note.trim() });
      notifySuccess('Candidate rejected and recorded in the discovery register.'); await loadDiscovery();
    } catch (requestError) { notifyError(requestError.message); } finally { setSaving(false); }
  }

  async function updateApplicationStatus(application, nextStatus) {
    if (!APPLICATION_STATUSES.includes(nextStatus) || nextStatus === (application.status || 'submitted')) return;

    const note = String(decisionNotes[application.id] ?? application.decision_notes ?? '').trim();
    const isFinalDecision = nextStatus === 'approved' || nextStatus === 'rejected';
    if (isFinalDecision && !note) {
      notifyError('Add a clear message to the applicant before approving or rejecting this application.');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');

    try {
      const now = new Date().toISOString();
      const updatePayload = { status: nextStatus };
      if (nextStatus === 'reviewing') {
        updatePayload.reviewed_at = application.reviewed_at || now;
        updatePayload.decision_at = null;
      } else if (isFinalDecision) {
        updatePayload.reviewed_at = application.reviewed_at || now;
        updatePayload.decision_at = now;
        updatePayload.decision_notes = note;
      } else {
        updatePayload.reviewed_at = null;
        updatePayload.decision_at = null;
      }

      const { data: updatedApplication, error: requestError } = await supabase
        .from('opportunity_applications')
        .update(updatePayload)
        .eq('id', application.id)
        .select('id,status,reviewed_at,decision_at,decision_notes')
        .maybeSingle();

      if (requestError) throw requestError;
      if (!updatedApplication) {
        throw new Error('The application status was not changed. Please check the administrator permissions for opportunity_applications.');
      }
      if (isFinalDecision) {
        setDecisionNotes((previous) => ({ ...previous, [application.id]: updatedApplication.decision_notes || '' }));
      }
      notifySuccess(`Application marked as ${statusLabel(updatedApplication.status)}.`);
      await loadApplications();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveDecisionNote(application) {
    if (!supabase) return;
    setSaving(true);
    setError('');
    setNotice('');
    const note = String(decisionNotes[application.id] ?? application.decision_notes ?? '').trim();
    try {
      const { data: updatedApplication, error: requestError } = await supabase
        .from('opportunity_applications')
        .update({ decision_notes: note || null })
        .eq('id', application.id)
        .select('id,decision_notes')
        .maybeSingle();
      if (requestError) throw requestError;
      if (!updatedApplication) {
        throw new Error('The review-team message was not saved. Supabase returned no updated application. Check the administrator UPDATE policy and column permissions for decision_notes.');
      }
      setDecisionNotes((previous) => ({ ...previous, [application.id]: updatedApplication.decision_notes ?? '' }));
      notifySuccess('Review-team message saved for this applicant.');
      await loadApplications();
    } catch (requestError) {
      notifyError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  const filteredOpportunities = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return opportunities;
    return opportunities.filter((row) =>
      [row.title, row.company, row.category, row.country, row.description, row.deadline]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  }, [opportunities, search]);

  const filteredApplications = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return applications;
    return applications.filter((row) =>
      [
        row.opportunity?.title,
        displayName(row.member_profile),
        row.member_profile?.email,
        row.application_message,
        row.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  }, [applications, search]);

  const filteredMembers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return members;
    return members.filter((row) =>
      [displayName(row), row.email, row.role, row.id]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  }, [members, search]);

  const publishedCount = opportunities.filter((row) => row.is_published === true || row.status === 'published').length;
  const pendingCount = applications.filter((row) => (row.status || 'submitted') === 'submitted').length;
  const opportunityReviewQueue = useMemo(() => opportunities
    .map((row) => ({ row, review: opportunityReviewReason(row) }))
    .filter((item) => item.review)
    .sort((left, right) => left.review.priority - right.review.priority
      || new Date(left.row.deadline || left.row.created_at || 0) - new Date(right.row.deadline || right.row.created_at || 0)),
  [opportunities]);
  const reviewQueueCounts = {
    urgent: opportunityReviewQueue.filter((item) => item.review.priority === 0).length,
    recheck: opportunityReviewQueue.filter((item) => item.review.priority === 1).length,
    source: opportunityReviewQueue.filter((item) => item.review.priority === 2).length,
    unverified: opportunityReviewQueue.filter((item) => item.review.priority === 3).length,
  };
  const closingSoonItems = useMemo(() => opportunities
    .filter((row) => row.is_published === true || row.status === 'published')
    .map((row) => ({ row, closing: opportunityClosingSoon(row) }))
    .filter((item) => item.closing)
    .sort((left, right) => left.closing.daysLeft - right.closing.daysLeft),
  [opportunities]);

  if (!supabase) {
    return (
      <section className="gdwa-admin">
        <h2>Owner &amp; Admin <em>Centre</em></h2>
        <p className="gdwa-admin-notice">The platform database connection is not configured.</p>
      </section>
    );
  }

  return (
    <section className="gdwa-admin">
      <div className="gdwa-admin-heading">
        <div>
          <div className="eyebrow dark">GDWA PLATFORM MANAGEMENT</div>
          <h2>Owner &amp; Admin <em>Centre</em></h2>
          <p>Manage opportunity listings, review applications and monitor registered member profiles.</p>
        </div>
        <span className="gdwa-admin-role">ADMINISTRATOR ACCESS</span>
      </div>

      <div className="gdwa-admin-tabs" role="tablist" aria-label="Administration sections">
        {[
          ['opportunities', 'Opportunities'],
          ['discovery', 'Discovery'],
          ['applications', 'Applications'],
          ['notifications', 'Notifications'],
          ['members', 'Members'],
          ['revenue', 'Revenue & Business'],

        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={activeTab === key ? 'selected' : ''}
            onClick={() => { setActiveTab(key); setSearch(''); setNotice(''); setError(''); }}
          >
            {label}
            {key === 'applications' && pendingCount > 0 ? ` (${pendingCount})` : ''}
            {key === 'notifications' && monitoringAlerts.length > 0 ? ` (${monitoringAlerts.length})` : ''}
          </button>
        ))}
      </div>

      {notice && <div className="gdwa-admin-notice" role="status">{notice}</div>}
      {error && <div className="gdwa-admin-notice" role="alert">{error}</div>}

      <div className="gdwa-admin-list-head">
        <div>
          <h3>
            {activeTab === 'opportunities' && 'Opportunity register'}
            {activeTab === 'discovery' && 'Automated Opportunity Discovery'}
            {activeTab === 'applications' && 'Application review'}
            {activeTab === 'notifications' && 'Administrator notifications'}
            {activeTab === 'members' && 'Member register'}
            {activeTab === 'revenue' && 'Revenue & Business Management'}
          </h3>
          <p className="gdwa-admin-footnote">
            {activeTab === 'opportunities' && `${opportunities.length} listings · ${publishedCount} marked as published`}
            {activeTab === 'discovery' && `${discoverySources.length} sources · ${discoveryCandidates.filter((item) => item.status === 'needs_review').length} candidates awaiting review`}
            {activeTab === 'applications' && `${applications.length} applications · ${pendingCount} awaiting review`}
            {activeTab === 'notifications' && 'Review monitoring alerts, assign owners and document resolutions'}
            {activeTab === 'members' && `${members.length} member profiles`}
            {activeTab === 'revenue' && 'Membership pricing · affiliate partnerships · employer packages · financial records'}
          </p>
        </div>
        <div className="gdwa-admin-actions">
          <button type="button" className="gdwa-admin-secondary" onClick={refreshActiveTab} disabled={loading || saving}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {activeTab !== 'notifications' && activeTab !== 'discovery' && activeTab !== 'revenue' && <label className="gdwa-admin-search">
        Search this register
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={`Search ${activeTab}…`}
        />
      </label>}


      {activeTab === 'discovery' && (
        <section className="gdwa-discovery-centre">
          <div className="gdwa-discovery-intro"><div><div className="eyebrow dark">NEW OPPORTUNITY PIPELINE</div><h3>Discover opportunities from trusted feeds</h3><p>GDWA checks enabled RSS and Atom feeds, collects candidate links and groups them for administrator review. Feed items are leads only—not proof that a vacancy is open or that applicants are eligible.</p></div><button type="button" className="gold" onClick={runDiscovery} disabled={discoveryRunning || saving}>{discoveryRunning ? 'Scanning sources…' : 'Run discovery now'}</button></div>
          <div className="gdwa-discovery-stats"><div><b>{discoverySources.length}</b><span>Configured sources</span></div><div><b>{discoverySources.filter((s) => s.enabled).length}</b><span>Enabled sources</span></div><div><b>{discoveryCandidates.filter((c) => c.status === 'needs_review' && !c.duplicate_candidate_id).length}</b><span>Primary candidates</span></div><div><b>{discoveryCandidates.filter((c) => c.status === 'duplicate' || c.duplicate_candidate_id).length}</b><span>Possible duplicates</span></div><div><b>{discoveryCandidates.filter((c) => c.status === 'draft_created').length}</b><span>Drafts created</span></div></div>
          <form className="gdwa-discovery-source-form" onSubmit={addDiscoverySource}><h4>Add a trusted RSS / Atom source</h4><div className="gdwa-admin-fields">
            <label>Source name<input required value={sourceForm.name} onChange={(e) => setSourceForm({ ...sourceForm, name: e.target.value })} placeholder="Official careers feed / opportunity provider" /></label>
            <label>Feed URL<input required type="url" value={sourceForm.feed_url} onChange={(e) => setSourceForm({ ...sourceForm, feed_url: e.target.value })} placeholder="https://provider.example/feed.xml" /></label>
            <label>GDWA pillar<select value={sourceForm.pillars} onChange={(e) => setSourceForm({ ...sourceForm, pillars: e.target.value })}>{['Freelancing & Remote Work','Global Careers & Employment','Digital Marketing','AI Business Centre','Affiliate Marketplace','Entrepreneurship','Investment Education'].map((p) => <option key={p}>{p}</option>)}</select></label>
            <label>Country / eligibility scope<input value={sourceForm.country_scope} onChange={(e) => setSourceForm({ ...sourceForm, country_scope: e.target.value })} placeholder="Worldwide / Kenya / Africa" /></label>
            <label>Check frequency<select value={sourceForm.cadence_hours} onChange={(e) => setSourceForm({ ...sourceForm, cadence_hours: Number(e.target.value) })}><option value={6}>Every 6 hours</option><option value={12}>Every 12 hours</option><option value={24}>Daily</option><option value={48}>Every 2 days</option><option value={168}>Weekly</option></select></label>
          </div><button type="submit" className="gold" disabled={saving}>Add and enable source</button><p className="gdwa-admin-footnote">Only add feeds published by a provider or a reputable opportunity publisher. HTTPS is required. The discovery worker does not crawl arbitrary websites or follow feed redirects.</p></form>
          <div className="gdwa-discovery-sources"><h4>Automated feed connections</h4>{discoverySources.length ? discoverySources.map((source) => <article key={source.id}><div><strong>{source.name}</strong><small>{source.feed_url}</small><small>{source.country_scope} · Every {source.cadence_hours} hours · Last scan: {formatDate(source.last_checked_at)} · {source.last_status || 'Not checked yet'} · {source.last_result_count ?? 0} candidates last scan{source.last_error ? ' · ' + source.last_error : ''}</small></div><button type="button" onClick={() => toggleDiscoverySource(source)} disabled={saving}>{source.enabled ? 'Pause' : 'Enable'}</button></article>) : <p>No discovery feeds have been configured yet. Add a trusted RSS or Atom feed above to begin collecting candidates.</p>}</div>
          <div className="gdwa-discovery-sources gdwa-trusted-directory"><h4>GDWA Trusted Source Directory ({trustedDirectory.length})</h4><p className="gdwa-admin-footnote">Curated organisations and platforms. “Manual review” sources are checked by an administrator; they are not crawled automatically. Inclusion is not an endorsement of every listing or a guarantee of eligibility.</p>{trustedDirectory.length ? trustedDirectory.map((source) => <article key={source.id}><div><strong>{source.name}</strong><small>{source.category} · {source.geographic_scope} · {source.access_method === 'rss' ? 'Automated feed candidate' : 'Manual review'}</small><small>{source.description}</small><small>Trust basis: {source.trust_basis} · Review interval: {source.review_interval_days} days</small></div><a href={source.website_url} target="_blank" rel="noreferrer">Official website ↗</a></article>) : <p>No curated sources have been added yet.</p>}</div>
          <div className="gdwa-discovery-candidates"><h4>Candidate review queue</h4>{discoveryCandidates.length ? discoveryCandidates.map((candidate) => <article key={candidate.id}><div className="gdwa-discovery-candidate-main"><span className={'gdwa-status ' + (candidate.status === 'needs_review' ? 'draft' : candidate.status === 'draft_created' ? 'live' : '')}>{statusLabel(candidate.status)}</span><strong>{candidate.title}</strong><small>Feed: {candidate.provider || 'Source not identified'} · {candidate.category || 'Unclassified'} · {candidate.country || 'Location scope unknown'}</small><small>Location: {candidate.location_text || candidate.country || 'Not extracted'} · Work mode: {candidate.work_mode || 'Not specified'}</small><small>Eligibility: {String(candidate.eligibility_flag || 'not assessed').replaceAll('_',' ')} · Deadline: {candidate.deadline ? formatDate(candidate.deadline) : 'Not extracted'}</small><small>Metadata completeness: {candidate.quality_score ?? 'Not scored'}/100 · Flags: {(candidate.quality_flags || []).length ? candidate.quality_flags.map((flag) => flag.replaceAll('_',' ')).join(' · ') : 'None recorded'}</small>{candidate.grouping_key && <small>Related vacancy group: {candidate.grouping_key}{candidate.duplicate_candidate_id ? ' · Duplicate language/version of another feed item' : ''}</small>}{candidate.duplicate_candidate_id && <small>Possible primary record: {discoveryCandidates.find((item) => item.id === candidate.duplicate_candidate_id)?.title || candidate.duplicate_candidate_id}</small>}<p>{candidate.summary || 'No feed summary was supplied.'}</p><small>First seen: {formatDate(candidate.first_seen_at)} · Last seen: {formatDate(candidate.last_seen_at)}</small>{candidate.review_note && <small>Review note: {candidate.review_note}</small>}</div><div className="gdwa-discovery-candidate-actions"><a href={candidate.source_url} target="_blank" rel="noreferrer">Open source ↗</a>{candidate.status === 'needs_review' && !candidate.duplicate_candidate_id && <button type="button" onClick={() => createDraftFromCandidate(candidate)} disabled={saving}>Create unpublished draft</button>}{candidate.status === 'needs_review' && <button type="button" className="danger" onClick={() => rejectDiscoveryCandidate(candidate)} disabled={saving}>Reject</button>}</div></article>) : <p>No candidates have been collected. Configure a feed and run discovery to start the review queue.</p>}</div>
          <p className="gdwa-admin-footnote">Discovery never publishes listings. Creating a draft only adds an unpublished record to the existing Opportunity Management Centre with verification status “unverified” and provider status “unknown”. Administrator review remains mandatory.</p>
        </section>
      )}
      {activeTab === 'opportunities' && (
        <section className="gdwa-review-queue" aria-labelledby="gdwa-review-queue-title">
          <div className="gdwa-review-queue-heading">
            <div>
              <div className="eyebrow dark">LISTING QUALITY CONTROL</div>
              <h3 id="gdwa-review-queue-title">Opportunity review queue</h3>
              <p>Items are ordered by urgency. Review the official provider source before changing a listing's status.</p>
            </div>
            <span className="gdwa-review-total">{opportunityReviewQueue.length} need attention</span>
          </div>
          <div className="gdwa-closing-soon gdwa-monitoring-alerts">
            <div className="gdwa-closing-soon-heading">
              <strong>Automated monitoring alerts</strong>
              <span>{monitoringAlerts.length} open alerts · scheduled daily at 8:15 a.m. EAT</span>
            </div>
            {monitoringAlerts.length ? (
              <div className="gdwa-review-items">
                {monitoringAlerts.map((alert) => {
                  const row = opportunities.find((item) => item.id === alert.opportunity_id);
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
                  return (
                    <article className="gdwa-review-item" key={alert.id}>
                      <div className="gdwa-review-item-main">
                        <span className={`gdwa-review-priority ${alert.severity === 'urgent' ? 'priority-0' : 'priority-1'}`}>{labels[alert.alert_type] || 'Review required'}</span>
                        <strong>{alert.opportunity_title}</strong>
                        <p>{alert.detail}</p>
                        <small>Detected: {formatDate(alert.detected_at)}{alert.due_at ? ' · Due: ' + formatDate(alert.due_at) : ''}</small>
                      </div>
                      {row && <div className="gdwa-review-item-actions"><button type="button" onClick={() => editOpportunity(row)}>Review listing</button></div>}
                    </article>
                  );
                })}
              </div>
            ) : <p className="gdwa-review-clear">No open monitoring alerts. The scheduled database check is active.</p>}
          </div>
          <div className="gdwa-review-summary">
            <div><strong>{reviewQueueCounts.urgent}</strong><span>Urgent / closed</span></div>
            <div><strong>{reviewQueueCounts.recheck}</strong><span>Re-check due</span></div>
            <div><strong>{reviewQueueCounts.source}</strong><span>Missing source</span></div>
            <div><strong>{reviewQueueCounts.unverified}</strong><span>Unverified</span></div>
            <div><strong>{closingSoonItems.length}</strong><span>Closing soon (7 days)</span></div>
          </div>
          {opportunityReviewQueue.length ? (
            <div className="gdwa-review-items">
              {opportunityReviewQueue.map(({ row, review }) => (
                <article className="gdwa-review-item" key={row.id}>
                  <div className="gdwa-review-item-main">
                    <span className={`gdwa-review-priority priority-${review.priority}`}>{review.label}</span>
                    <strong>{row.title || 'Untitled opportunity'}</strong>
                    <small>{row.company || 'Provider not specified'} · {row.category || 'Uncategorised'} · {row.country || 'Location not specified'}</small>
                    <p>{review.detail}</p>
                    <small>{row.deadline ? `Deadline: ${formatDate(row.deadline)}` : 'No deadline recorded'}{row.verified_at ? ` · Last checked: ${formatDate(row.verified_at)}` : ''}</small>
                  </div>
                  <div className="gdwa-review-item-actions">
                    {row.source_url && <a href={row.source_url} target="_blank" rel="noreferrer">Open source ↗</a>}
                    <button type="button" onClick={() => editOpportunity(row)}>Review listing</button>
                  </div>
                </article>
              ))}
            </div>
          ) : <p className="gdwa-review-clear">All current opportunity records meet the basic review checks. Continue monitoring provider deadlines.</p>}
          <div className="gdwa-closing-soon">
            <div className="gdwa-closing-soon-heading">
              <strong>Closing soon</strong>
              <span>{closingSoonItems.length} published {closingSoonItems.length === 1 ? 'listing' : 'listings'} · next 7 days</span>
            </div>
            {closingSoonItems.length ? (
              <div className="gdwa-review-items">
                {closingSoonItems.map(({ row, closing }) => (
                  <article className="gdwa-review-item" key={row.id}>
                    <div className="gdwa-review-item-main">
                      <span className={`gdwa-review-priority closing-priority-${closing.priority}`}>{closing.label}</span>
                      <strong>{row.title || 'Untitled opportunity'}</strong>
                      <small>{row.company || 'Provider not specified'} · Deadline: {formatDate(row.deadline)}</small>
                    </div>
                    <div className="gdwa-review-item-actions">
                      {row.source_url && <a href={row.source_url} target="_blank" rel="noreferrer">Open source ↗</a>}
                      <button type="button" onClick={() => editOpportunity(row)}>Review listing</button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="gdwa-review-clear">No verified published opportunities are due to close within the next 7 days.</p>}
          </div>
          <div className="gdwa-closing-soon gdwa-source-check-history">
            <div className="gdwa-closing-soon-heading">
              <strong>External source checks</strong>
              <span>{sourceChecks.length} latest automated checks · daily at 9:00 a.m. EAT</span>
            </div>
            {sourceChecks.length ? (
              <div className="gdwa-review-items">
                {sourceChecks.map((check) => (
                  <article className="gdwa-review-item" key={check.id}>
                    <div className="gdwa-review-item-main">
                      <span className={`gdwa-review-priority ${['possible_closed','http_error','redirect_review','fetch_failed'].includes(check.source_signal) ? 'priority-0' : check.changed_since_last_check ? 'priority-1' : 'priority-2'}`}>
                        {statusLabel(check.source_signal)}
                      </span>
                      <strong>{check.opportunity_title}</strong>
                      <small>{check.source_kind === 'provider_source' ? 'Provider source' : 'Application page'} · {formatDate(check.checked_at)} · HTTP {check.http_status ?? 'not available'}</small>
                      <p>{check.signal_detail}{check.changed_since_last_check ? ' Page content differs from the previous check; review the changes.' : ''}</p>
                    </div>
                    <div className="gdwa-review-item-actions">
                      <a href={check.checked_url} target="_blank" rel="noreferrer">Open checked source ↗</a>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="gdwa-review-clear">No external source checks have completed yet. The first scheduled run is pending.</p>}
          </div>
          <div className="gdwa-closing-soon gdwa-verification-history">
            <div className="gdwa-closing-soon-heading">
              <strong>Recent verification activity</strong>
              <span>{verificationEvents.length} latest administrator checks</span>
            </div>
            {verificationEvents.length ? (
              <div className="gdwa-review-items">
                {verificationEvents.map((event) => (
                  <article className="gdwa-review-item" key={event.id}>
                    <div className="gdwa-review-item-main">
                      <strong>{event.opportunity_title}</strong>
                      <small>{formatDate(event.reviewed_at)} · Provider: {statusLabel(event.provider_status)} · Verification: {statusLabel(event.new_verification_status)}</small>
                      <p>{event.evidence_note || 'Manual review recorded.'}</p>
                    </div>
                    {event.evidence_url && <div className="gdwa-review-item-actions"><a href={event.evidence_url} target="_blank" rel="noreferrer">Evidence source ↗</a></div>}
                  </article>
                ))}
              </div>
            ) : <p className="gdwa-review-clear">No administrator verification events have been recorded yet.</p>}
          </div>
          <p className="gdwa-admin-footnote">External checks retrieve the saved provider and application URLs, record HTTP responses and detect possible page changes or closure wording. They do not automatically change provider status, verification status, deadlines or publication. Every candidate requires administrator review. Manual decisions are retained in the audit history.</p>
        </section>
      )}

      {activeTab === 'opportunities' && (
        <>
          <form className="gdwa-admin-form" onSubmit={saveOpportunity}>
            <div className="gdwa-admin-form-title">
              <div>
                <div className="eyebrow dark">{editingId ? 'EDIT LISTING' : 'NEW LISTING'}</div>
                <h3>{editingId ? 'Update opportunity' : 'Create an opportunity'}</h3>
              </div>
              {editingId && <button type="button" className="gdwa-admin-textbtn" onClick={resetForm}>Cancel edit</button>}
            </div>

            <div className="gdwa-admin-fields">
              <label>Opportunity title *
                <input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Remote freelance opportunity" />
              </label>
              <label>Company / provider
                <input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} placeholder="Provider name" />
              </label>
              <label>Category
                <input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder="e.g. Freelancing & Remote Work" />
              </label>
              <label>Country / location
                <input value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} placeholder="Worldwide" />
              </label>
              <label>External application URL
                <input type="url" value={form.application_url} onChange={(event) => setForm({ ...form, application_url: event.target.value })} placeholder="https://…" />
                <small className="gdwa-field-hint">Use the direct provider application page. HTTPS links only.</small>
              </label>
              <label>Application deadline
                <input type="date" value={form.deadline} onChange={(event) => setForm({ ...form, deadline: event.target.value })} />
              </label>
              <label>Official source / provider page
                <input type="url" value={form.source_url} onChange={(event) => setForm({ ...form, source_url: event.target.value })} placeholder="https://official-provider.example/opportunity" />
                <small className="gdwa-field-hint">Required for verified listings. Use the employer or programme's official page.</small>
              </label>
              <label>Verification status
                <select value={form.verification_status} onChange={(event) => setForm({ ...form, verification_status: event.target.value })}>
                  <option value="unverified">Not yet verified</option>
                  <option value="verified">Verified by GDWA</option>
                  <option value="expired">Expired / closed</option>
                  <option value="rejected">Rejected / unsafe</option>
                </select>
              </label>
              <label>Provider application status
                <select value={form.provider_status} onChange={(event) => setForm({ ...form, provider_status: event.target.value })}>
                  <option value="unknown">Not confirmed</option>
                  <option value="accepting">Accepting applications</option>
                  <option value="paused">Temporarily paused</option>
                  <option value="not_accepting">Not accepting applications</option>
                  <option value="closed">Closed</option>
                </select>
                <small className="gdwa-field-hint">This is separate from GDWA's source verification. Only choose “Accepting” after checking the provider's live application page.</small>
              </label>
              <label className="gdwa-source-confirm">
                <input type="checkbox" checked={providerReviewConfirmed} onChange={(event) => setProviderReviewConfirmed(event.target.checked)} />
                <span>I checked the official provider page and confirm the selected application status. GDWA will record this check time and schedule another review in 24 hours. Select this whenever you recheck a listing, even if its status has not changed.</span>
              </label>
              {form.verification_status === 'verified' && (
                <label className="gdwa-source-confirm">
                  <input
                    type="checkbox"
                    checked={sourceReviewConfirmed}
                    onChange={(event) => setSourceReviewConfirmed(event.target.checked)}
                  />
                  <span>I have opened the official provider source and checked that this opportunity, eligibility details and application route are current.</span>
                </label>
              )}
            </div>
            <label>Eligibility notes
              <textarea rows="2" value={form.eligibility_notes} onChange={(event) => setForm({ ...form, eligibility_notes: event.target.value })} placeholder="Countries, age, skills, experience or other restrictions." />
            </label>
            <label>Fees and payment notes
              <textarea rows="2" value={form.fee_notes} onChange={(event) => setForm({ ...form, fee_notes: event.target.value })} placeholder="State whether applying is free, whether training is paid, or if fees are unclear." />
            </label>
            <label>Verification notes (internal)
              <textarea rows="2" value={form.verification_notes} onChange={(event) => setForm({ ...form, verification_notes: event.target.value })} placeholder="What was checked, who was contacted and any limitations." />
            </label>

            <label>Opportunity description *
              <textarea required rows="4" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Describe the opportunity, requirements and application process." />
            </label>
            <div className="gdwa-admin-actions">
              <button type="submit" className="gold" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create listing'}</button>
              {!editingId && <button type="button" className="gdwa-admin-secondary" onClick={resetForm}>Clear form</button>}
            </div>
            <p className="gdwa-admin-footnote">Verified listings require an official HTTPS source link and an explicit confirmation that the provider page was checked. Publishing requires both an official source link and an application link. Editing an unchanged verified listing preserves its review date; changing either link requires a fresh source review.</p>
          </form>

          {loading ? <p>Loading opportunity listings…</p> : filteredOpportunities.length ? (
            <div className="gdwa-admin-table-wrap">
              <table className="gdwa-admin-table">
                <thead><tr><th>Opportunity</th><th>Category / location</th><th>Created</th><th>Publication</th><th>Verification</th><th>Actions</th></tr></thead>
                <tbody>
                  {filteredOpportunities.map((row) => {
                    const published = row.is_published === true || row.status === 'published';
                    return (
                      <tr key={row.id}>
                        <td><strong>{row.title || 'Untitled opportunity'}</strong><small>{row.company || 'Provider not specified'}</small></td>
                        <td>{row.category || '—'}<small>{row.country || '—'}</small></td>
                        <td>{formatDate(row.created_at)}</td>
                        <td><span className={`gdwa-status ${published ? 'live' : 'draft'}`}>{published ? 'Published' : 'Draft / Unpublished'}</span></td>
                        <td><span className={`gdwa-status ${opportunityReviewState(row)==='verified'?'live':opportunityReviewState(row)==='expired'||opportunityReviewState(row)==='rejected'?'expired':'draft'}`}>{opportunityReviewState(row)==='verified'?'Verified':opportunityReviewState(row)==='expired'?'Expired / deadline passed':opportunityReviewState(row)==='recheck'?'Re-verification due':opportunityReviewState(row)==='rejected'?'Rejected':'Unverified'}</span><small>{row.source_url?'Source supplied':'No source URL'}{row.verified_at? ` · Checked ${formatDate(row.verified_at)}` : ''}</small></td>
                        <td><div className="gdwa-row-actions">
                          <button type="button" onClick={() => editOpportunity(row)}>Edit</button>
                          <button type="button" onClick={() => setOpportunityPublished(row, !published)} disabled={saving}>{published ? 'Unpublish' : 'Publish'}</button>
                          <button type="button" className="danger" onClick={() => deleteOpportunity(row)} disabled={saving}>Delete</button>
                        </div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="gdwa-admin-notice">No opportunity listings match this search.</p>}
        </>
      )}

      {activeTab === 'applications' && (
        loading ? <p>Loading applications…</p> : filteredApplications.length ? (
          <div className="gdwa-admin-table-wrap">
            <table className="gdwa-admin-table gdwa-applications-table">
              <thead><tr><th>Applicant</th><th>Opportunity</th><th>Application message</th><th>Submitted</th><th>Review status</th><th>Review started</th><th>Decision date</th><th>Message to applicant</th></tr></thead>
              <tbody>
                {filteredApplications.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{displayName(row.member_profile)}</strong><small>{row.member_profile?.email || row.user_id || 'Member account'}</small></td>
                    <td><strong>{row.opportunity?.title || 'Opportunity'}</strong><small>{row.opportunity?.company || row.opportunity?.category || ''}</small></td>
                    <td><div className="gdwa-application-message">{row.application_message || 'No message supplied.'}</div></td>
                    <td>{formatDate(row.created_at)}</td>
                    <td>
                      <select
                        className="gdwa-application-status"
                        value={row.status || 'submitted'}
                        disabled={saving}
                        onChange={(event) => updateApplicationStatus(row, event.target.value)}
                        aria-label={`Review status for ${displayName(row.member_profile)}`}
                      >
                        {APPLICATION_STATUSES.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
                      </select>
                    </td>
                    <td>{formatDate(row.reviewed_at)}</td>
                    <td>{formatDate(row.decision_at)}</td>
                    <td>
                      <details className="gdwa-application-history"><summary>View history ({applicationEvents.filter((event) => event.application_id === row.id).length})</summary><ol>{applicationEvents.filter((event) => event.application_id === row.id).map((event) => <li key={event.id}><strong>{statusLabel(event.event_type)}</strong><small>{formatDate(event.created_at)}</small>{event.previous_status && event.new_status && <small>{statusLabel(event.previous_status)} → {statusLabel(event.new_status)}</small>}{event.note && <p>{event.note}</p>}</li>)}</ol></details>
                      <div className="gdwa-review-note-editor">
                        <textarea
                          rows="3"
                          value={decisionNotes[row.id] ?? row.decision_notes ?? ''}
                          onChange={(event) => setDecisionNotes((previous) => ({ ...previous, [row.id]: event.target.value }))}
                          placeholder="Add next steps, request information, or explain the decision…"
                          aria-label={`Message to ${displayName(row.member_profile)}`}
                        />
                        <button type="button" onClick={() => saveDecisionNote(row)} disabled={saving}>
                          {saving ? 'Saving…' : 'Save message'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="gdwa-admin-notice">No applications match this search.</p>
      )}

      {activeTab === 'notifications' && <NotificationCentre supabase={supabase} notify={notifyNotification} />}

      {activeTab === 'revenue' && <GDWARevenueCentre supabase={supabase} />}

      {activeTab === 'members' && (
        loading ? <p>Loading member profiles…</p> : filteredMembers.length ? (
          <div className="gdwa-admin-table-wrap">
            <table className="gdwa-admin-table">
              <thead><tr><th>Member</th><th>Email</th><th>Account role</th><th>Joined</th><th>Profile ID</th></tr></thead>
              <tbody>
                {filteredMembers.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{displayName(row)}</strong></td>
                    <td>{row.email || 'Not stored in profile'}</td>
                    <td><span className={`gdwa-status ${row.role === 'admin' ? 'live' : ''}`}>{row.role || 'member'}</span></td>
                    <td>{formatDate(row.created_at)}</td>
                    <td><small>{row.id || '—'}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="gdwa-admin-notice">No member profiles match this search.</p>
      )}

      <p className="gdwa-admin-footnote">
        Administrative actions are subject to Supabase row-level security and the permissions assigned to your administrator account.
      </p>
    </section>
  );
}
