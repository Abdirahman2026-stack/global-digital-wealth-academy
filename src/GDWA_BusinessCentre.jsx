import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './GDWA_BusinessCentre.css';

const SERVICES = [
  { name: 'Graphic design & branding', detail: 'Social media graphics, flyers, presentations and brand assets.', icon: '✦' },
  { name: 'Content & documents', detail: 'Writing, editing, proofreading, reports and document formatting.', icon: '✎' },
  { name: 'Social media management', detail: 'Content calendars, post creation, publishing support and reporting.', icon: '◎' },
  { name: 'Virtual assistance', detail: 'Email support, online research, scheduling and administration.', icon: '▤' },
  { name: 'Data & AI services', detail: 'Data entry, collection, annotation and quality checks where authorised.', icon: '⌘' },
  { name: 'Website & digital support', detail: 'Website content updates, product listings and online business support.', icon: '↗' },
  { name: 'Research & information management', detail: 'Desk research, information compilation and survey data support.', icon: '⌕' },
];

const PARTNERSHIP_AREAS = [
  'Digital skills training',
  'Freelancer referrals / talent sourcing',
  'Affiliate or referral programme',
  'Digital service contracts',
  'Sponsored training or mentorship',
  'Technology and platform collaboration',
  'Project-based work opportunities',
];
const REQUEST_STATUSES = ['submitted','reviewing','quotation_preparing','quoted','accepted','declined','in_progress','completed','cancelled'];
const PARTNER_STATUSES = ['submitted','reviewing','contacted','approved','declined','closed'];
const fieldClass = 'gdwa-business-field';
const pretty = value => String(value || '').replaceAll('_',' ').replace(/\b\w/g, x => x.toUpperCase());

export default function GDWABusinessCentre({ supabase, userId, isAdmin, onSignIn }) {
  const [tab,setTab] = useState('overview');
  const [clientForm,setClientForm] = useState({contact_name:'',organisation_name:'',email:'',country:'Kenya',service_category:SERVICES[0].name,project_title:'',project_description:'',budget_range:'To be discussed',currency:'USD',preferred_timeline:'Flexible'});
  const [partnerForm,setPartnerForm] = useState({contact_name:'',organisation_name:'',email:'',website_url:'',country:'Kenya',collaboration_areas:[],message:''});
  const [clientRows,setClientRows] = useState([]);
  const [partnerRows,setPartnerRows] = useState([]);
  const [notes,setNotes] = useState({});
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');

  const load = useCallback(async () => {
    if (!supabase || !userId) { setLoading(false); return; }
    setLoading(true); setError('');
    const clientQuery = supabase.from('gdwa_client_requests').select('*').order('created_at',{ascending:false}).limit(100);
    const partnerQuery = supabase.from('gdwa_partner_enquiries').select('*').order('created_at',{ascending:false}).limit(100);
    const [clients,partners] = await Promise.all([clientQuery,partnerQuery]);
    const failed = clients.error || partners.error;
    if (failed) setError(failed.message || 'Your GDWA business requests could not be loaded.');
    else {
      setClientRows(clients.data || []);
      setPartnerRows(partners.data || []);
      const drafts = {};
      [...(clients.data||[]),...(partners.data||[])].forEach(row => { drafts[row.id] = row.admin_notes || ''; });
      setNotes(drafts);
    }
    setLoading(false);
  },[supabase,userId]);

  useEffect(()=>{ load(); },[load]);

  const totalOpen = useMemo(()=>clientRows.filter(x=>!['completed','cancelled','declined'].includes(x.status)).length + partnerRows.filter(x=>!['approved','declined','closed'].includes(x.status)).length,[clientRows,partnerRows]);

  async function submitClient(event) {
    event.preventDefault();
    if (!userId) { onSignIn?.(); return; }
    setSaving(true); setNotice(''); setError('');
    const payload = {...clientForm,created_by:userId,contact_name:clientForm.contact_name.trim(),organisation_name:clientForm.organisation_name.trim()||null,email:clientForm.email.trim().toLowerCase(),project_title:clientForm.project_title.trim(),project_description:clientForm.project_description.trim()};
    const {error:saveError} = await supabase.from('gdwa_client_requests').insert(payload);
    if (saveError) setError(saveError.message || 'Your service request could not be submitted.');
    else {
      setNotice('Your service request has been submitted. GDWA will review the scope and contact you before any work or payment is agreed.');
      setClientForm({...clientForm,project_title:'',project_description:'',budget_range:'To be discussed'});
      setTab('my-requests'); await load();
    }
    setSaving(false);
  }

  async function submitPartner(event) {
    event.preventDefault();
    if (!userId) { onSignIn?.(); return; }
    if (partnerForm.collaboration_areas.length===0) { setError('Select at least one area of proposed collaboration.'); return; }
    setSaving(true); setNotice(''); setError('');
    const payload = {...partnerForm,created_by:userId,contact_name:partnerForm.contact_name.trim(),organisation_name:partnerForm.organisation_name.trim(),email:partnerForm.email.trim().toLowerCase(),website_url:partnerForm.website_url.trim()||null,message:partnerForm.message.trim()};
    const {error:saveError} = await supabase.from('gdwa_partner_enquiries').insert(payload);
    if (saveError) setError(saveError.message || 'Your partnership enquiry could not be submitted.');
    else {
      setNotice('Your partnership enquiry has been submitted for GDWA review. Submission does not mean a partnership has been approved.');
      setPartnerForm({...partnerForm,collaboration_areas:[],message:''});
      setTab('my-requests'); await load();
    }
    setSaving(false);
  }

  async function updateRow(table,row,patch) {
    setSaving(true); setNotice(''); setError('');
    const {error:saveError} = await supabase.from(table).update({...patch,updated_at:new Date().toISOString()}).eq('id',row.id);
    if (saveError) setError(saveError.message || 'The request could not be updated.');
    else { setNotice('Request record updated.'); await load(); }
    setSaving(false);
  }

  function toggleArea(area) {
    setPartnerForm(current=>({...current,collaboration_areas:current.collaboration_areas.includes(area)?current.collaboration_areas.filter(x=>x!==area):[...current.collaboration_areas,area]}));
  }

  return <main className="inner gdwa-business-centre">
    <div className="eyebrow dark">GDWA WORK, CLIENTS & PARTNERSHIPS</div>
    <h1>Turn digital skills into <em>real services.</em></h1>
    <p className="sub">Connect with GDWA about digital services, freelancer talent, corporate collaboration and sponsored skills programmes. Every request is reviewed before terms are agreed.</p>
    <div className="gdwa-business-hero">
      <div><span className="gdwa-business-kicker">THE GDWA BUSINESS ECOSYSTEM</span><h2>Learning. Talent. Clients.<br/><em>Shared opportunity.</em></h2><p>GDWA is developing a network that connects trained digital talent with organisations and clients seeking reliable digital support.</p></div>
      <div className="gdwa-business-stats"><div><b>07</b><span>Service categories</span></div><div><b>{userId?totalOpen:'—'}</b><span>Open requests in your account</span></div></div>
    </div>
    <div className="gdwa-business-tabs" role="tablist" aria-label="Business centre sections">
      {[['overview','Overview'],['client','Request a service'],['partner','Partner with GDWA'],['my-requests','My requests'],...(isAdmin?[['admin','Review submissions']]:[])].map(([value,label])=><button type="button" role="tab" aria-selected={tab===value} className={tab===value?'active':''} key={value} onClick={()=>setTab(value)}>{label}</button>)}
    </div>
    {notice&&<div className="gdwa-business-alert success" role="status">{notice}</div>}
    {error&&<div className="gdwa-business-alert error" role="alert">{error}</div>}

    {tab==='overview'&&<>
      <section className="gdwa-business-section"><div className="eyebrow dark">WHAT GDWA CAN DELIVER</div><h2>Digital services catalogue</h2><p className="sub">Services are matched to available and assessed talent. Scope, price, delivery time and revisions are confirmed in writing before a project starts.</p>
        <div className="gdwa-service-grid">{SERVICES.map(service=><article className="gdwa-service-card" key={service.name}><span>{service.icon}</span><h3>{service.name}</h3><p>{service.detail}</p><button type="button" onClick={()=>{setClientForm(v=>({...v,service_category:service.name}));setTab('client')}}>Request this service →</button></article>)}</div>
      </section>
      <section className="gdwa-business-split">
        <article><div className="eyebrow dark">FOR ORGANISATIONS</div><h2>Build a partnership with GDWA.</h2><p>Explore training, talent sourcing, affiliate arrangements, technology collaboration and sponsored programmes.</p><button className="gold" type="button" onClick={()=>setTab('partner')}>Submit partnership enquiry →</button></article>
        <article><div className="eyebrow dark">FOR BUSINESSES & INDIVIDUALS</div><h2>Request digital support.</h2><p>Tell us what you need. GDWA will review the scope and, where suitable, prepare a quotation and identify available talent.</p><button className="gold" type="button" onClick={()=>setTab('client')}>Request a service →</button></article>
      </section>
      <div className="gdwa-business-footnote">GDWA is building this service network. Submission of a request does not guarantee a partner, freelancer, project, employment or income. No payment is collected through this form.</div>
    </>}

    {tab==='client'&&<section className="gdwa-business-section"><div className="eyebrow dark">CLIENT REQUEST</div><h2>Tell us about your project.</h2><p className="sub">Submit a brief so GDWA can assess the work, skills required and possible delivery arrangements.</p>
      {!userId?<div className="empty"><b>Sign in to submit a service request.</b><p>Your request will be linked securely to your GDWA account.</p><button className="gold" onClick={onSignIn}>Sign in to continue</button></div>:<form className="gdwa-business-form" onSubmit={submitClient}>
        <label>Contact person<input required maxLength="120" className={fieldClass} value={clientForm.contact_name} onChange={e=>setClientForm({...clientForm,contact_name:e.target.value})}/></label>
        <label>Organisation / business (optional)<input maxLength="180" className={fieldClass} value={clientForm.organisation_name} onChange={e=>setClientForm({...clientForm,organisation_name:e.target.value})}/></label>
        <label>Contact email<input required type="email" maxLength="254" className={fieldClass} value={clientForm.email} onChange={e=>setClientForm({...clientForm,email:e.target.value})}/></label>
        <label>Country<input required maxLength="100" className={fieldClass} value={clientForm.country} onChange={e=>setClientForm({...clientForm,country:e.target.value})}/></label>
        <label>Service category<select className={fieldClass} value={clientForm.service_category} onChange={e=>setClientForm({...clientForm,service_category:e.target.value})}>{SERVICES.map(x=><option key={x.name}>{x.name}</option>)}</select></label>
        <label>Project title<input required minLength="3" maxLength="180" className={fieldClass} value={clientForm.project_title} onChange={e=>setClientForm({...clientForm,project_title:e.target.value})}/></label>
        <label className="wide">Project description / deliverables<textarea required minLength="20" maxLength="5000" rows="5" className={fieldClass} value={clientForm.project_description} onChange={e=>setClientForm({...clientForm,project_description:e.target.value})} placeholder="Describe the work, expected deliverables, audience and any important requirements."/></label>
        <label>Indicative budget<select className={fieldClass} value={clientForm.budget_range} onChange={e=>setClientForm({...clientForm,budget_range:e.target.value})}>{['To be discussed','Under USD 50','USD 50–200','USD 201–500','USD 501–1,000','Above USD 1,000'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Currency<select className={fieldClass} value={clientForm.currency} onChange={e=>setClientForm({...clientForm,currency:e.target.value})}>{['USD','KES','EUR','GBP'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Preferred timeline<select className={fieldClass} value={clientForm.preferred_timeline} onChange={e=>setClientForm({...clientForm,preferred_timeline:e.target.value})}>{['Flexible','Urgent (within 7 days)','2–4 weeks','1–2 months'].map(x=><option key={x}>{x}</option>)}</select></label>
        <div className="wide gdwa-business-form-actions"><button className="gold" disabled={saving}>{saving?'Submitting…':'Submit service request'}</button><small>No payment is collected by submitting this request. GDWA will provide written terms before work begins.</small></div>
      </form>}
    </section>}

    {tab==='partner'&&<section className="gdwa-business-section"><div className="eyebrow dark">CORPORATE PARTNERSHIP ENQUIRY</div><h2>Explore collaboration with GDWA.</h2><p className="sub">For companies, platforms, institutions, NGOs and training providers interested in working with GDWA.</p>
      {!userId?<div className="empty"><b>Sign in to submit a partnership enquiry.</b><p>Company and contact details will be associated with your GDWA account.</p><button className="gold" onClick={onSignIn}>Sign in to continue</button></div>:<form className="gdwa-business-form" onSubmit={submitPartner}>
        <label>Contact person<input required maxLength="120" className={fieldClass} value={partnerForm.contact_name} onChange={e=>setPartnerForm({...partnerForm,contact_name:e.target.value})}/></label>
        <label>Company / organisation<input required maxLength="180" className={fieldClass} value={partnerForm.organisation_name} onChange={e=>setPartnerForm({...partnerForm,organisation_name:e.target.value})}/></label>
        <label>Business email<input required type="email" maxLength="254" className={fieldClass} value={partnerForm.email} onChange={e=>setPartnerForm({...partnerForm,email:e.target.value})}/></label>
        <label>Official website (optional)<input type="url" className={fieldClass} value={partnerForm.website_url} onChange={e=>setPartnerForm({...partnerForm,website_url:e.target.value})} placeholder="https://…"/></label>
        <label>Country<input required maxLength="100" className={fieldClass} value={partnerForm.country} onChange={e=>setPartnerForm({...partnerForm,country:e.target.value})}/></label>
        <fieldset className="wide gdwa-business-checks"><legend>Proposed collaboration areas</legend>{PARTNERSHIP_AREAS.map(area=><label key={area}><input type="checkbox" checked={partnerForm.collaboration_areas.includes(area)} onChange={()=>toggleArea(area)}/>{area}</label>)}</fieldset>
        <label className="wide">Tell us about your organisation and proposed collaboration<textarea required minLength="20" maxLength="4000" rows="5" className={fieldClass} value={partnerForm.message} onChange={e=>setPartnerForm({...partnerForm,message:e.target.value})}/></label>
        <div className="wide gdwa-business-form-actions"><button className="gold" disabled={saving}>{saving?'Submitting…':'Submit partnership enquiry'}</button><small>Submitting an enquiry is not a partnership approval or a commitment by either party.</small></div>
      </form>}
    </section>}

    {tab==='my-requests'&&<section className="gdwa-business-section"><div className="eyebrow dark">YOUR GDWA ACTIVITY</div><h2>My requests</h2>{!userId?<div className="empty"><b>Sign in to view your requests.</b><button className="gold" onClick={onSignIn}>Sign in</button></div>:loading?<p>Loading your requests…</p>:<div className="gdwa-business-request-grid">
      <article><h3>Client service requests</h3>{clientRows.length?clientRows.map(row=><div className="gdwa-business-request" key={row.id}><b>{row.project_title}</b><span>{pretty(row.status)}</span><small>{row.service_category} · {new Date(row.created_at).toLocaleDateString()}</small>{row.admin_notes&&<p>{row.admin_notes}</p>}</div>):<p>No client requests yet.</p>}</article>
      <article><h3>Partnership enquiries</h3>{partnerRows.length?partnerRows.map(row=><div className="gdwa-business-request" key={row.id}><b>{row.organisation_name}</b><span>{pretty(row.status)}</span><small>{row.collaboration_areas?.join(' · ')} · {new Date(row.created_at).toLocaleDateString()}</small>{row.admin_notes&&<p>{row.admin_notes}</p>}</div>):<p>No partnership enquiries yet.</p>}</article>
    </div>}</section>}

    {tab==='admin'&&isAdmin&&<section className="gdwa-business-section"><div className="eyebrow dark">OWNER REVIEW DESK</div><h2>Review client and partnership submissions.</h2>{loading?<p>Loading submissions…</p>:<div className="gdwa-business-request-grid">
      <article><h3>Client requests ({clientRows.length})</h3>{clientRows.length?clientRows.map(row=><div className="gdwa-business-review" key={row.id}><div className="gdwa-business-review-head"><b>{row.project_title}</b><span>{pretty(row.status)}</span></div><p>{row.contact_name} · {row.email} · {row.country}</p><p>{row.organisation_name||'Individual client'} · {row.service_category} · {row.budget_range} {row.currency}</p><p>{row.project_description}</p><label>Admin notes<textarea rows="2" value={notes[row.id]??''} onChange={e=>setNotes(v=>({...v,[row.id]:e.target.value}))}/></label><div className="gdwa-business-review-actions"><select className={fieldClass} value={row.status} onChange={e=>updateRow('gdwa_client_requests',row,{status:e.target.value})}>{REQUEST_STATUSES.map(x=><option key={x} value={x}>{pretty(x)}</option>)}</select><button type="button" className="outline-dark" disabled={saving} onClick={()=>updateRow('gdwa_client_requests',row,{admin_notes:notes[row.id]||null})}>Save notes</button></div></div>):<p>No client requests have been submitted.</p>}</article>
      <article><h3>Partnership enquiries ({partnerRows.length})</h3>{partnerRows.length?partnerRows.map(row=><div className="gdwa-business-review" key={row.id}><div className="gdwa-business-review-head"><b>{row.organisation_name}</b><span>{pretty(row.status)}</span></div><p>{row.contact_name} · {row.email} · {row.country}</p>{row.website_url&&<p><a href={row.website_url} target="_blank" rel="noreferrer">Official website ↗</a></p>}<p>{row.collaboration_areas?.join(' · ')}</p><p>{row.message}</p><label>Admin notes<textarea rows="2" value={notes[row.id]??''} onChange={e=>setNotes(v=>({...v,[row.id]:e.target.value}))}/></label><div className="gdwa-business-review-actions"><select className={fieldClass} value={row.status} onChange={e=>updateRow('gdwa_partner_enquiries',row,{status:e.target.value})}>{PARTNER_STATUSES.map(x=><option key={x} value={x}>{pretty(x)}</option>)}</select><button type="button" className="outline-dark" disabled={saving} onClick={()=>updateRow('gdwa_partner_enquiries',row,{admin_notes:notes[row.id]||null})}>Save notes</button></div></div>):<p>No partnership enquiries have been submitted.</p>}</article>
    </div>}</section>}
    <p className="gdwa-business-legal">GDWA does not guarantee project allocation, employment, partnership approval or earnings. All scopes, prices, commissions, delivery standards and payment arrangements must be agreed in writing. No payment is collected through this enquiry module.</p>
  </main>;
}
