import React, { useEffect, useState } from "react";

/**
 * GDWA Owner/Admin Centre
 * Usage in App.jsx:
 *   import AdminCentre from "./AdminCentre.jsx";
 *   <AdminCentre supabase={sb} />
 *
 * Render this component only when the signed-in profile has role === "admin".
 * Supabase RLS remains the authority; this UI check is not a security boundary.
 */
export default function AdminCentre({ supabase }) {
  const [tab, setTab] = useState("opportunities");
  const [opportunities, setOpportunities] = useState([]);
  const [members, setMembers] = useState([]);
  const [applications, setApplications] = useState([]);
  const [applicationPeople, setApplicationPeople] = useState({});
  const [applicationOpportunities, setApplicationOpportunities] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const blank = {
    title: "",
    description: "",
    category: "Freelancing & Remote Work",
    opportunity_type: "Job",
    country: "Worldwide",
    application_url: "",
    deadline: "",
    is_published: false
  };
  const [form, setForm] = useState(blank);

  async function loadOpportunities() {
    setLoading(true);
    const { data, error } = await supabase
      .from("opportunities")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) setNotice(error.message);
    else setOpportunities(data || []);
    setLoading(false);
  }

  async function loadApplications() {
    setLoading(true);
    setNotice("");
    const { data, error } = await supabase
      .from("opportunity_applications")
      .select("id, opportunity_id, user_id, application_message, status, created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      setNotice(error.message);
      setApplications([]);
      setLoading(false);
      return;
    }
    const rows = data || [];
    setApplications(rows);
    const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
    const opportunityIds = [...new Set(rows.map(row => row.opportunity_id).filter(Boolean))];
    const [peopleResult, opportunityResult] = await Promise.all([
      userIds.length
        ? supabase.from("profiles").select("id, full_name, phone, country").in("id", userIds)
        : Promise.resolve({ data: [], error: null }),
      opportunityIds.length
        ? supabase.from("opportunities").select("id, title, category, country").in("id", opportunityIds)
        : Promise.resolve({ data: [], error: null })
    ]);
    if (peopleResult.error) setNotice(`Applications loaded, but applicant details could not be loaded: ${peopleResult.error.message}`);
    if (opportunityResult.error) setNotice(`Applications loaded, but opportunity details could not be loaded: ${opportunityResult.error.message}`);
    setApplicationPeople(Object.fromEntries((peopleResult.data || []).map(person => [person.id, person])));
    setApplicationOpportunities(Object.fromEntries((opportunityResult.data || []).map(item => [item.id, item])));
    setLoading(false);
  }

  async function updateApplicationStatus(application, status) {
    setNotice("");
    const { error } = await supabase
      .from("opportunity_applications")
      .update({ status })
      .eq("id", application.id);
    if (error) {
      setNotice(error.message);
      return;
    }
    setApplications(current => current.map(item => item.id === application.id ? { ...item, status } : item));
    setNotice("Application status updated.");
  }

  async function loadMembers() {
    setLoading(true);
    // RLS must permit admins to SELECT profiles.
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, phone, country, role, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) setNotice(error.message);
    else setMembers(data || []);
    setLoading(false);
  }

  useEffect(() => {
    if (!supabase) return;
    loadOpportunities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  function startNew() {
    setEditing(null);
    setForm(blank);
    setNotice("");
  }

  function startEdit(item) {
    setEditing(item.id);
    setForm({
      title: item.title || "",
      description: item.description || "",
      category: item.category || "Freelancing & Remote Work",
      opportunity_type: item.opportunity_type || "Job",
      country: item.country || "Worldwide",
      application_url: item.application_url || "",
      deadline: item.deadline ? String(item.deadline).slice(0, 10) : "",
      is_published: !!item.is_published
    });
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveOpportunity(event) {
    event.preventDefault();
    if (!form.title.trim()) return setNotice("Please enter an opportunity title.");
    setSaving(true);
    setNotice("");
    const title = form.title.trim();
    const slugBase = title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const payload = {
      title,
      slug: editing
        ? (opportunities.find(item => item.id === editing)?.slug || `${slugBase || "opportunity"}-${Date.now().toString(36)}`)
        : `${slugBase || "opportunity"}-${Date.now().toString(36)}`,
      description: form.description.trim(),
      category: form.category,
      opportunity_type: form.opportunity_type,
      country: form.country.trim() || "Worldwide",
      application_url: form.application_url.trim() || null,
      deadline: form.deadline || null,
      is_published: form.is_published
    };

    let query;
    if (editing) {
      query = supabase.from("opportunities").update(payload).eq("id", editing);
    } else {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) {
        setNotice(authError.message);
        setSaving(false);
        return;
      }
      query = supabase.from("opportunities").insert({
        ...payload,
        created_by: authData?.user?.id || null
      });
    }

    const { error } = await query;
    if (error) setNotice(error.message);
    else {
      setNotice(editing ? "Opportunity updated." : "Opportunity created.");
      startNew();
      await loadOpportunities();
    }
    setSaving(false);
  }

  async function togglePublish(item) {
    setNotice("");
    const { error } = await supabase
      .from("opportunities")
      .update({ is_published: !item.is_published })
      .eq("id", item.id);
    if (error) setNotice(error.message);
    else {
      setNotice(item.is_published ? "Opportunity unpublished." : "Opportunity published.");
      await loadOpportunities();
    }
  }

  async function deleteOpportunity(item) {
    if (!window.confirm(`Delete "${item.title}"? This cannot be undone.`)) return;
    setNotice("");
    const { error } = await supabase.from("opportunities").delete().eq("id", item.id);
    if (error) setNotice(error.message);
    else {
      setNotice("Opportunity deleted.");
      await loadOpportunities();
    }
  }

  function change(field, value) {
    setForm(current => ({ ...current, [field]: value }));
  }

  return (
    <section className="gdwa-admin">
      <div className="gdwa-admin-heading">
        <div>
          <div className="eyebrow dark">GDWA OWNER WORKSPACE</div>
          <h2>Administration <em>centre</em></h2>
          <p>Manage platform listings and review member accounts.</p>
        </div>
        <span className="gdwa-admin-role">Administrator</span>
      </div>

      <div className="gdwa-admin-tabs">
        <button className={tab === "opportunities" ? "selected" : ""} onClick={() => { setTab("opportunities"); loadOpportunities(); }}>
          Opportunities
        </button>
        <button className={tab === "applications" ? "selected" : ""} onClick={() => { setTab("applications"); loadApplications(); }}>
          Applications
        </button>
        <button className={tab === "members" ? "selected" : ""} onClick={() => { setTab("members"); loadMembers(); }}>
          Members
        </button>
      </div>

      {notice && <div className="gdwa-admin-notice" role="status">{notice}</div>}

      {tab === "opportunities" && (
        <>
          <form className="gdwa-admin-form" onSubmit={saveOpportunity}>
            <div className="gdwa-admin-form-title">
              <h3>{editing ? "Edit opportunity" : "Publish a new opportunity"}</h3>
              {editing && <button type="button" className="gdwa-admin-textbtn" onClick={startNew}>Cancel edit</button>}
            </div>
            <label>
              Opportunity title *
              <input value={form.title} onChange={e => change("title", e.target.value)} required maxLength={160} />
            </label>
            <label>
              Description
              <textarea value={form.description} onChange={e => change("description", e.target.value)} rows={4} />
            </label>
            <div className="gdwa-admin-fields">
              <label>
                Category
                <select value={form.category} onChange={e => change("category", e.target.value)}>
                  {["Freelancing & Remote Work", "Digital Marketing", "Online Jobs", "AI Business Centre", "Affiliate Marketing", "Entrepreneurship", "Investment Education", "Other"].map(x => <option key={x}>{x}</option>)}
                </select>
              </label>
              <label>
                Opportunity type
                <select value={form.opportunity_type} onChange={e => change("opportunity_type", e.target.value)}>
                  {["Job", "Freelance Project", "Training", "Scholarship", "Business Partnership", "Affiliate", "Other"].map(x => <option key={x}>{x}</option>)}
                </select>
              </label>
              <label>
                Country / location
                <input value={form.country} onChange={e => change("country", e.target.value)} placeholder="Worldwide / Kenya" />
              </label>
              <label>
                Application deadline
                <input type="date" value={form.deadline} onChange={e => change("deadline", e.target.value)} />
              </label>
            </div>
            <label>
              Application link
              <input type="url" value={form.application_url} onChange={e => change("application_url", e.target.value)} placeholder="https://…" />
            </label>
            <label className="gdwa-admin-check">
              <input type="checkbox" checked={form.is_published} onChange={e => change("is_published", e.target.checked)} />
              Publish immediately (visible to the public)
            </label>
            <div className="gdwa-admin-actions">
              <button className="gold" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create opportunity"}</button>
              <button type="button" className="gdwa-admin-secondary" onClick={startNew}>Clear form</button>
            </div>
          </form>

          <div className="gdwa-admin-list-head">
            <h3>Opportunity listings</h3>
            <button className="gdwa-admin-secondary" onClick={loadOpportunities}>Refresh</button>
          </div>
          {loading ? <p>Loading listings…</p> : opportunities.length === 0 ? (
            <div className="empty">No opportunities have been added yet.</div>
          ) : (
            <div className="gdwa-admin-table-wrap">
              <table className="gdwa-admin-table">
                <thead><tr><th>Opportunity</th><th>Category</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {opportunities.map(item => (
                    <tr key={item.id}>
                      <td><strong>{item.title}</strong><small>{item.country || "Location not specified"}</small></td>
                      <td>{item.category || "Other"}</td>
                      <td><span className={item.is_published ? "gdwa-status live" : "gdwa-status draft"}>{item.is_published ? "Published" : "Draft"}</span></td>
                      <td>
                        <div className="gdwa-row-actions">
                          <button onClick={() => startEdit(item)}>Edit</button>
                          <button onClick={() => togglePublish(item)}>{item.is_published ? "Unpublish" : "Publish"}</button>
                          <button className="danger" onClick={() => deleteOpportunity(item)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "applications" && (
        <>
          <div className="gdwa-admin-list-head">
            <h3>Member applications</h3>
            <button className="gdwa-admin-secondary" onClick={loadApplications}>Refresh applications</button>
          </div>
          <p className="gdwa-admin-footnote">Review applications submitted through GDWA. Status changes are saved to the protected Supabase database.</p>
          {loading ? <p>Loading applications…</p> : applications.length === 0 ? (
            <div className="empty">No applications have been submitted yet.</div>
          ) : (
            <div className="gdwa-admin-table-wrap">
              <table className="gdwa-admin-table gdwa-applications-table">
                <thead><tr><th>Applicant</th><th>Opportunity</th><th>Message</th><th>Submitted</th><th>Review status</th></tr></thead>
                <tbody>
                  {applications.map(application => {
                    const person = applicationPeople[application.user_id] || {};
                    const opportunity = applicationOpportunities[application.opportunity_id] || {};
                    const currentStatus = application.status || "submitted";
                    return (
                      <tr key={application.id}>
                        <td>
                          <strong>{person.full_name || "GDWA member"}</strong>
                          <small>{person.country || "Country not provided"}{person.phone ? ` · ${person.phone}` : ""}</small>
                        </td>
                        <td><strong>{opportunity.title || "Opportunity"}</strong><small>{opportunity.category || ""}</small></td>
                        <td className="gdwa-application-message">{application.application_message || "No message provided."}</td>
                        <td>{application.created_at ? new Date(application.created_at).toLocaleString() : "—"}</td>
                        <td>
                          <select
                            className="gdwa-application-status"
                            aria-label={`Review status for ${person.full_name || "applicant"}`}
                            value={currentStatus}
                            onChange={event => updateApplicationStatus(application, event.target.value)}
                          >
                            {["submitted", "reviewing", "approved", "rejected"].map(status => (
                              <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "members" && (
        <>
          <div className="gdwa-admin-list-head">
            <h3>Registered members</h3>
            <button className="gdwa-admin-secondary" onClick={loadMembers}>Refresh members</button>
          </div>
          {loading ? <p>Loading members…</p> : members.length === 0 ? (
            <div className="empty">No member profiles were returned.</div>
          ) : (
            <div className="gdwa-admin-table-wrap">
              <table className="gdwa-admin-table">
                <thead><tr><th>Name</th><th>Country</th><th>Phone</th><th>Role</th></tr></thead>
                <tbody>
                  {members.map(member => (
                    <tr key={member.id}>
                      <td><strong>{member.full_name || "New member"}</strong><small>{member.id}</small></td>
                      <td>{member.country || "—"}</td>
                      <td>{member.phone || "—"}</td>
                      <td><span className="gdwa-status">{member.role || "member"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="gdwa-admin-footnote">This screen is read-only for member roles. Assigning administrator privileges remains a separate owner-controlled security operation.</p>
        </>
      )}
    </section>
  );
}
