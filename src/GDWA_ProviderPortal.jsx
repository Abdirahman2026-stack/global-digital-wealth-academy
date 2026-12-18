import React, { useCallback, useEffect, useState } from 'react';

const TYPES = ['job','internship','scholarship','training','funding','project','volunteering','other'];
const ORG_TYPES = ['employer','nonprofit','government','educational','recruitment_agency','platform','other'];
const blank = {organisation_name:'',contact_name:'',contact_email:'',contact_phone:'',organisation_website:'',organisation_type:'employer',opportunity_title:'',opportunity_type:'job',category:'',country:'Worldwide',description:'',eligibility_notes:'',application_url:'',official_source_url:'',deadline:'',fee_disclosure:'No fee stated; provider must confirm all costs and disclose them clearly.',provider_evidence:''};
const label = (v='') => String(v).replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());
const secure = v => {try {const u=new URL(v);return u.protocol==='https:'&&!!u.hostname;} catch{return false;}};
const fieldStyle={width:'100%',padding:'12px',border:'1px solid #d9deea',borderRadius:9,font:'inherit',boxSizing:'border-box',background:'#fff',color:'#17223c'};
const fieldLabel={display:'block',fontWeight:650,fontSize:13,marginBottom:6,color:'#26334e'};
function Field({title,children}){return <label style={{display:'block',minWidth:0}}><span style={fieldLabel}>{title}</span>{children}</label>}
export default function GDWAProviderPortal({supabase,session,profile,isAdmin}){
 const [form,setForm]=useState({...blank,contact_name:profile?.full_name||'',contact_email:session?.user?.email||''});
 const [rows,setRows]=useState([]),[queue,setQueue]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[notes,setNotes]=useState({});
 const [tab,setTab]=useState(isAdmin?'review':'submit');
 const userId=session?.user?.id;
 const load=useCallback(async()=>{
  if(!supabase||!userId)return;
  const own=await supabase.from('gdwa_provider_submissions').select('*').eq('provider_user_id',userId).order('created_at',{ascending:false});
  if(own.error)throw own.error;setRows(own.data||[]);
  if(isAdmin){const all=await supabase.from('gdwa_provider_submissions').select('*').order('created_at',{ascending:false}).limit(250);if(all.error)throw all.error;setQueue(all.data||[]);}
 },[supabase,userId,isAdmin]);
 useEffect(()=>{load().catch(e=>setError(e.message||'Unable to load submissions.'));},[load]);
 const change=(key,value)=>setForm(old=>({...old,[key]:value}));
 async function submit(e){
  e.preventDefault();setError('');setNotice('');
  if(!userId){setError('Please sign in before submitting an opportunity.');return;}
  if(!secure(form.organisation_website)||!secure(form.application_url)||!secure(form.official_source_url)){setError('Organisation website, application link and official source must be valid HTTPS links.');return;}
  if(form.description.trim().length<40){setError('Please provide at least 40 characters describing the opportunity.');return;}
  setBusy(true);
  const payload={...form,provider_user_id:userId,deadline:form.deadline?new Date(form.deadline).toISOString():null};
  const {error:e2}=await supabase.from('gdwa_provider_submissions').insert(payload);
  setBusy(false);
  if(e2){setError(e2.message);return;}
  setForm({...blank,contact_name:profile?.full_name||'',contact_email:session?.user?.email||''});
  setNotice('Submission received. It is private to your account and GDWA reviewers until an administrator approves it.');
  await load();
 }
 async function decide(row,status){
  setBusy(true);setError('');setNotice('');
  const patch={status,admin_notes:notes[row.id]||row.admin_notes||'',reviewed_by:userId,reviewed_at:new Date().toISOString(),updated_at:new Date().toISOString()};
  const {error:e}=await supabase.from('gdwa_provider_submissions').update(patch).eq('id',row.id);
  setBusy(false);if(e){setError(e.message);return;}
  setNotice('Review decision saved. The provider can see the updated status.');await load();
 }
 if(!session)return <main className="inner"><div className="eyebrow dark">PROVIDER PARTNERSHIP CENTRE</div><h1>Submit an <em>opportunity.</em></h1><div className="empty"><b>Sign in required</b><p>Create a GDWA account or sign in to submit and track opportunities.</p></div></main>;
 const input=(key,placeholder='',type='text')=><input style={fieldStyle} type={type} value={form[key]} placeholder={placeholder} onChange={e=>change(key,e.target.value)} required/>;
 return <main className="inner" style={{maxWidth:1120}}>
  <div className="eyebrow dark">GDWA PROVIDER & PARTNERSHIP CENTRE</div><h1>Publish with <em>confidence.</em></h1>
  <p className="sub">Employers, organisations and platforms can submit opportunities for independent GDWA review. Submissions are not public until approved by an administrator.</p>
  <div style={{display:'flex',gap:10,flexWrap:'wrap',margin:'24px 0'}}>
   <button className={tab==='submit'?'gold':'outline-dark'} onClick={()=>setTab('submit')}>Submit opportunity</button>
   <button className={tab==='tracking'?'gold':'outline-dark'} onClick={()=>setTab('tracking')}>My submissions ({rows.length})</button>
   {isAdmin&&<button className={tab==='review'?'gold':'outline-dark'} onClick={()=>setTab('review')}>Admin review queue ({queue.filter(x=>!['approved','rejected','withdrawn'].includes(x.status)).length})</button>}
  </div>
  {error&&<div className="notice" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}
  {tab==='submit'&&<form onSubmit={submit} style={{background:'#fff',border:'1px solid #e1e5ee',borderRadius:16,padding:22,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:16}}>
   <div style={{gridColumn:'1/-1'}}><h2>Organisation details</h2></div>
   <Field title="Organisation / provider name">{input('organisation_name','Registered or public name')}</Field>
   <Field title="Contact person">{input('contact_name','Full name')}</Field>
   <Field title="Contact email">{input('contact_email','name@organisation.org','email')}</Field>
   <Field title="Contact phone">{input('contact_phone','Include country code')}</Field>
   <Field title="Official organisation website">{input('organisation_website','https://...','url')}</Field>
   <Field title="Organisation type"><select style={fieldStyle} value={form.organisation_type} onChange={e=>change('organisation_type',e.target.value)}>{ORG_TYPES.map(x=><option key={x} value={x}>{label(x)}</option>)}</select></Field>
   <div style={{gridColumn:'1/-1',borderTop:'1px solid #e8ebf1',paddingTop:12}}><h2>Opportunity details</h2></div>
   <Field title="Opportunity title">{input('opportunity_title','Clear role or programme title')}</Field>
   <Field title="Opportunity type"><select style={fieldStyle} value={form.opportunity_type} onChange={e=>change('opportunity_type',e.target.value)}>{TYPES.map(x=><option key={x} value={x}>{label(x)}</option>)}</select></Field>
   <Field title="Category">{input('category','e.g. Remote work, technology, education')}</Field>
   <Field title="Country / location">{input('country','Worldwide, Kenya, Remote...')}</Field>
   <Field title="Application deadline (if any)"><input style={fieldStyle} type="datetime-local" value={form.deadline} onChange={e=>change('deadline',e.target.value)}/></Field>
   <Field title="Application page (HTTPS)">{input('application_url','https://...','url')}</Field>
   <Field title="Official source / announcement (HTTPS)">{input('official_source_url','https://...','url')}</Field>
   <div style={{gridColumn:'1/-1'}}><Field title="Description (minimum 40 characters)"><textarea style={{...fieldStyle,minHeight:130}} value={form.description} onChange={e=>change('description',e.target.value)} required minLength={40} maxLength={12000}/></Field></div>
   <div style={{gridColumn:'1/-1'}}><Field title="Eligibility and requirements"><textarea style={fieldStyle} value={form.eligibility_notes} onChange={e=>change('eligibility_notes',e.target.value)} rows={3}/></Field></div>
   <div style={{gridColumn:'1/-1'}}><Field title="Fees, costs and compensation disclosure"><textarea style={fieldStyle} value={form.fee_disclosure} onChange={e=>change('fee_disclosure',e.target.value)} rows={3}/></Field></div>
   <div style={{gridColumn:'1/-1'}}><Field title="Supporting evidence or verification notes"><textarea style={fieldStyle} value={form.provider_evidence} onChange={e=>change('provider_evidence',e.target.value)} rows={3} placeholder="Official reference, public announcement, registration or contact verification details."/></Field></div>
   <div style={{gridColumn:'1/-1',display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}><button className="gold" type="submit" disabled={busy}>{busy?'Submitting…':'Submit for GDWA review'}</button><span style={{fontSize:12,color:'#667085'}}>Submitting does not guarantee publication. GDWA may request evidence or decline a listing.</span></div>
  </form>}
  {tab==='tracking'&&<section style={{display:'grid',gap:12}}>{rows.length===0?<div className="empty">You have not submitted any opportunities yet.</div>:rows.map(row=><article key={row.id} style={{background:'#fff',border:'1px solid #e1e5ee',borderRadius:13,padding:18}}><div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><h3 style={{margin:0}}>{row.opportunity_title}</h3><b>{label(row.status)}</b></div><p>{row.organisation_name} · {label(row.opportunity_type)} · {new Date(row.created_at).toLocaleDateString()}</p>{row.admin_notes&&<p><b>GDWA reviewer:</b> {row.admin_notes}</p>}<small>Reference: {row.id}</small></article>)}</section>}
  {tab==='review'&&isAdmin&&<section style={{display:'grid',gap:12}}>{queue.length===0?<div className="empty">No provider submissions yet.</div>:queue.map(row=><article key={row.id} style={{background:'#fff',border:'1px solid #e1e5ee',borderRadius:13,padding:18}}><div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><div><h3 style={{margin:'0 0 5px'}}>{row.opportunity_title}</h3><b>{label(row.status)}</b> · {row.organisation_name}</div><small>{new Date(row.created_at).toLocaleString()}</small></div><p>{row.description}</p><p><b>Contact:</b> {row.contact_name} · {row.contact_email} · {row.contact_phone||'No phone supplied'}</p><p><b>Organisation:</b> <a href={row.organisation_website} target="_blank" rel="noreferrer">Website</a> · <a href={row.official_source_url} target="_blank" rel="noreferrer">Official source</a> · <a href={row.application_url} target="_blank" rel="noreferrer">Application</a></p><p><b>Eligibility:</b> {row.eligibility_notes||'Not supplied'}</p><p><b>Fee disclosure:</b> {row.fee_disclosure}</p><textarea style={{...fieldStyle,minHeight:70}} value={notes[row.id]??row.admin_notes??''} onChange={e=>setNotes(old=>({...old,[row.id]:e.target.value}))} placeholder="Reviewer notes / information requested"/><div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>{['screening','needs_information','approved','rejected'].map(status=><button key={status} className={status==='approved'?'gold':'outline-dark'} disabled={busy} onClick={()=>decide(row,status)}>{label(status)}</button>)}</div><small>Approval records a review decision only. It does not automatically publish the opportunity.</small></article>)}</section>}
  <p style={{fontSize:12,color:'#68738a',marginTop:24}}>GDWA independently reviews provider identity, source authenticity, eligibility, application routes and fee disclosures. Never pay an intermediary to secure publication.</p>
 </main>;
}
