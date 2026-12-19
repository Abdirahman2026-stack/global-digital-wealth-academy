import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';

const CHECKLIST=[
  'Review the opportunity description and provider details.',
  'Read the provider instructions and confirm any terms before starting.',
  'Complete a relevant GDWA Academy course if you need the skills.',
  'Wait for a specific assignment before treating the opportunity as paid work.'
];
const ASSIGNMENT_STATUSES=['assigned','in_progress','submitted','under_review','revision_requested','accepted','completed','cancelled'];
const PAYMENT_STATUSES=['pending','processing','paid','failed','cancelled'];
const label=value=>String(value||'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const date=value=>value?new Date(value+'T00:00:00').toLocaleDateString():'Not set';

export default function GDWAWorkCentre({supabase,userId,isAdmin=false,applications=[]}){
 const [onboarding,setOnboarding]=useState([]);
 const [assignments,setAssignments]=useState([]);
 const [submissions,setSubmissions]=useState([]);
 const [payments,setPayments]=useState([]);
 const [attachments,setAttachments]=useState([]);
 const [selectedFiles,setSelectedFiles]=useState({});
  const [uploadProgress,setUploadProgress]=useState({});
 const fileInputRefs=useRef({});
 const [allApplications,setAllApplications]=useState([]);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [form,setForm]=useState({application_id:'',title:'',description:'',requirements:'',deadline:'',currency:'USD',agreed_amount:''});
 const [submissionText,setSubmissionText]=useState({});
 const [submissionLinks,setSubmissionLinks]=useState({});
 const [reviewNotes,setReviewNotes]=useState({});
 const [paymentForms,setPaymentForms]=useState({});
 const approvedApps=useMemo(()=>allApplications.filter(a=>a.status==='approved'),[allApplications]);

 const load=useCallback(async()=>{
  if(!supabase||!userId)return;
  setBusy(true);setError('');
  try{
   const [o,a,s,p,att]=await Promise.all([
    supabase.from('gdwa_application_onboarding').select('*').order('created_at',{ascending:false}),
    supabase.from('gdwa_work_assignments').select('*').order('created_at',{ascending:false}),
    supabase.from('gdwa_assignment_submissions').select('*').order('submitted_at',{ascending:false}),
    supabase.from('gdwa_assignment_payments').select('*').order('updated_at',{ascending:false}),
    supabase.from('gdwa_submission_attachments').select('*').order('created_at',{ascending:true})
   ]);
   if(o.error)throw o.error;if(a.error)throw a.error;if(s.error)throw s.error;if(p.error)throw p.error;if(att.error)throw att.error;
   setOnboarding(o.data||[]);
   let assignmentRows=a.data||[];
   if(isAdmin&&assignmentRows.length){
    const ids=[...new Set(assignmentRows.map(x=>x.user_id).filter(Boolean))];
    if(ids.length){const people=await supabase.from('profiles').select('id,full_name').in('id',ids);if(people.error)throw people.error;const byId=new Map((people.data||[]).map(x=>[x.id,x]));assignmentRows=assignmentRows.map(x=>({...x,member:byId.get(x.user_id)}));}
   }
   setAssignments(assignmentRows);setSubmissions(s.data||[]);setPayments(p.data||[]);
   const attachmentRows=await Promise.all((att.data||[]).map(async item=>{const {data,error}=await supabase.storage.from('gdwa-work-submissions').createSignedUrl(item.object_path,3600);return {...item,signed_url:error?null:data?.signedUrl};}));
   setAttachments(attachmentRows);
   if(isAdmin){
    const {data,error:appError}=await supabase.from('opportunity_applications').select('id,user_id,opportunity_id,status,application_message,created_at').eq('status','approved').order('created_at',{ascending:false});
    if(appError)throw appError;
    const ids=[...new Set((data||[]).map(x=>x.user_id).filter(Boolean))];
    let profiles=[];
    if(ids.length){const p=await supabase.from('profiles').select('id,full_name').in('id',ids);if(p.error)throw p.error;profiles=p.data||[];}
    const map=new Map(profiles.map(x=>[x.id,x]));
    setAllApplications((data||[]).map(x=>({...x,member:map.get(x.user_id)})));
   }
  }catch(e){setError(e.message||'The Work Centre could not load. Apply the GDWA database migration and try again.');}
  finally{setBusy(false);}
 },[supabase,userId,isAdmin]);
 useEffect(()=>{load();},[load]);

 async function saveChecklist(row,index,checked){
  const next=[...new Set([...(row.completed_steps||[]).filter(n=>n!==index),...(checked?[index]:[])])].sort();
  const status=next.length===CHECKLIST.length?'completed':next.length?'in_progress':'not_started';
  const {error:e}=await supabase.from('gdwa_application_onboarding').update({completed_steps:next,onboarding_status:status,updated_at:new Date().toISOString()}).eq('application_id',row.application_id);
  if(e){setError(e.message);return;}
  setOnboarding(prev=>prev.map(x=>x.application_id===row.application_id?{...x,completed_steps:next,onboarding_status:status}:x));
 }
 async function createAssignment(e){
  e.preventDefault();setBusy(true);setError('');setMessage('');
  try{
   const app=approvedApps.find(x=>x.id===form.application_id);if(!app)throw new Error('Choose an approved application.');
   if(!form.title.trim()||!form.description.trim())throw new Error('Enter an assignment title and description.');
   if(!form.deadline)throw new Error('Set an agreed deadline before creating this assignment.');
   if(!/^[A-Z]{3}$/.test(form.currency.trim().toUpperCase()))throw new Error('Enter a valid three-letter currency code, such as USD or KES.');
   if(form.agreed_amount!==''&&(!Number.isFinite(Number(form.agreed_amount))||Number(form.agreed_amount)<0))throw new Error('Enter a valid agreed amount or leave it blank if no payment has been agreed.');
   const payload={application_id:app.id,user_id:app.user_id,opportunity_id:app.opportunity_id,title:form.title.trim(),description:form.description.trim(),requirements:form.requirements.trim()||null,deadline:form.deadline||null,currency:form.currency.trim().toUpperCase()||'USD',agreed_amount:form.agreed_amount===''?null:Number(form.agreed_amount),status:'assigned'};
   const {error:e}=await supabase.from('gdwa_work_assignments').insert(payload);if(e)throw e;
   setMessage('Specific work assignment created and linked to the approved member.');setForm({application_id:'',title:'',description:'',requirements:'',deadline:'',currency:'USD',agreed_amount:''});await load();
  }catch(e){setError(e.message||'Could not create assignment.');}finally{setBusy(false);}
 }
 async function updateAssignment(row,patch){
  if(['accepted','completed'].includes(patch.status)){
   const confirmed=window.confirm('Confirm that the deliverables defined in this assignment have been submitted and reviewed. Continue only if the assignment scope has been met.');
   if(!confirmed)return;
   const accepted=submissions.filter(s=>s.assignment_id===row.id&&s.status==='accepted');
   if(!accepted.length){setError('This assignment cannot be marked accepted or completed until at least one submission has been reviewed and accepted.');return;}
  }
  if(patch.status==='cancelled'&&!window.confirm('Cancel this assignment? The member will no longer be expected to complete it.'))return;
  if(row.status==='cancelled'&&patch.status&&patch.status!=='cancelled'&&!window.confirm('Reopen this cancelled assignment?'))return;
  setBusy(true);setError('');setMessage('');
  const {error:e}=await supabase.from('gdwa_work_assignments').update({...patch,updated_at:new Date().toISOString()}).eq('id',row.id);
  if(e)setError(e.message);else{setMessage('Assignment updated.');await load();}
  setBusy(false);
 }
 async function openAlternatePhonePicker(rowId){
  // Prefer the browser File System Access picker where available. It returns
  // file handles directly, avoiding the Android <input type="file"> hand-off
  // that has repeatedly returned an empty FileList on this device.
  const fallback=()=>{
   const input=fileInputRefs.current[rowId];
   try{
    if(typeof input?.showPicker==='function')input.showPicker();
    else input?.click();
    setMessage('This browser is using its standard phone file picker. If no filename appears, this browser does not expose a working file-selection API for this session.');
   }catch(e){
    setError('The phone file picker could not be opened: '+(e.message||'browser restriction'));
   }
  };
  if(typeof window==='undefined'||typeof window.showOpenFilePicker!=='function'){
   fallback();
   return;
  }
  try{
   const handles=await window.showOpenFilePicker({
    multiple:true,
    excludeAcceptAllOption:false,
    types:[{description:'GDWA work files',accept:{
     'image/jpeg':['.jpg','.jpeg'],
     'image/png':['.png'],
     'image/webp':['.webp'],
     'image/gif':['.gif'],
     'application/pdf':['.pdf'],
     'video/mp4':['.mp4'],
     'video/quicktime':['.mov'],
     'video/webm':['.webm']
    }}]
   });
   const picked=await Promise.all(handles.map(handle=>handle.getFile()));
   if(!picked.length){setMessage('No files were selected.');return;}
   handlePickedFiles(rowId,picked);
  }catch(e){
   if(e?.name==='AbortError')return;
   // Some mobile browsers expose the API but do not implement it fully.
   // Fall back to the visible native input rather than blocking the member.
   fallback();
  }
 }
 function checkNativeFileList(rowId){
  // Read the actual DOM FileList on demand. This distinguishes a missing
  // browser selection event from Android returning an empty FileList.
  const input=fileInputRefs.current[rowId];
  const picked=Array.from(input?.files||[]);
  if(!picked.length){
   setSelectedFiles(prev=>({...prev,[rowId]:[]}));
   setMessage('GDWA checked the phone file input, but Android returned an empty file list. The file picker closed without handing a file to the page.');
   return;
  }
  const invalid=picked.find(file=>file.size>50*1024*1024);
  if(invalid){setError(invalid.name+' exceeds the 50 MB file limit.');return;}
  if(picked.length>10){setError('A submission can contain up to 10 files.');return;}
  setSelectedFiles(prev=>({...prev,[rowId]:picked}));
  setError('');
  setMessage('GDWA can read '+picked.length+' selected file(s) from your phone.');
 }
 function handlePickedFiles(rowId,pickedFiles){
  const picked=Array.from(pickedFiles||[]);
  if(!picked.length){
   setMessage('The picker returned without any files. Please try again.');
   return;
  }
  const allowed=['image/jpeg','image/png','image/webp','image/gif','application/pdf','video/mp4','video/quicktime','video/webm'];
  const invalidType=picked.find(file=>!allowed.includes(file.type));
  if(invalidType){
   setError(invalidType.name+' is not a supported file type. Choose an image, PDF or video file.');
   return;
  }
  const existing=selectedFiles[rowId]||[];
  const combined=[...existing];
  for(const file of picked){
   if(!combined.some(old=>old.name===file.name&&old.size===file.size&&old.lastModified===file.lastModified))combined.push(file);
  }
  if(combined.length>10){
   setError('A submission can contain up to 10 files. Remove some files before adding more.');
   return;
  }
  const invalid=combined.find(file=>file.size>50*1024*1024);
  if(invalid){
   setError(invalid.name+' exceeds the 50 MB file limit.');
   return;
  }
  setSelectedFiles(prev=>({...prev,[rowId]:combined}));
  setError('');
  setMessage(picked.length+' file(s) received. '+combined.length+' file(s) now ready to submit.');
 }
 function handleFileSelection(rowId,event){
  handlePickedFiles(rowId,event.currentTarget?.files||[]);
 }
 async function submitWork(row){
  const text=String(submissionText[row.id]||'').trim();
  const attachmentLink=String(submissionLinks[row.id]||'').trim();
  let parsedLink=null;
  if(attachmentLink){try{parsedLink=new URL(attachmentLink);if(!['http:','https:'].includes(parsedLink.protocol))throw new Error();}catch{setError('Enter a valid http or https sharing link.');return;}}
  // Read the native input as a fallback: Android browsers can retain FileList
  // on the input even when React state has not refreshed yet.
  const nativeFiles=fileInputRefs.current[row.id]?.files;
  const files=Array.from(selectedFiles[row.id]?.length?selectedFiles[row.id]:(nativeFiles||[]));
  if(!text&&!files.length&&!parsedLink){setError('Add a description, paste a file link or attach a file before submitting.');return;}
  if(files.length>10){setError('You can attach up to 10 files to one submission. Submit additional files in a separate submission.');return;}
  const allowed=['image/jpeg','image/png','image/webp','image/gif','application/pdf','video/mp4','video/quicktime','video/webm'];
  const invalid=files.find(file=>!allowed.includes(file.type));
  if(invalid){setError('This file type is not supported. Choose an image, PDF or video file.');return;}
  const tooLarge=files.find(file=>file.size>50*1024*1024);
  if(tooLarge){setError('Each attachment must be 50 MB or smaller.');return;}
  setBusy(true);setUploadProgress(p=>({...p,[row.id]:0}));setError('');setMessage(files.length?'Uploading 0 of '+files.length+' attachments…':'Submitting your work… please wait.');
  try{
   const {data:submission,error:submissionError}=await supabase.from('gdwa_assignment_submissions').insert({assignment_id:row.id,user_id:userId,submission_text:text|| (parsedLink?'File shared by link for review.':'Files attached for review.'),attachment_url:parsedLink?.href||null}).select('*').single();
   if(submissionError)throw submissionError;
   for(let i=0;i<files.length;i++){
    const file=files[i];
    setMessage('Uploading attachment '+(i+1)+' of '+files.length+': '+file.name);
    const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const path=userId+'/'+row.id+'/'+submission.id+'/'+Date.now()+'-'+i+'-'+safeName;
    const {error:uploadError}=await supabase.storage.from('gdwa-work-submissions').upload(path,file,{contentType:file.type,upsert:false});
    if(uploadError)throw new Error('Your submission text was saved, but an attachment could not be uploaded: '+uploadError.message);
    const {error:metadataError}=await supabase.from('gdwa_submission_attachments').insert({submission_id:submission.id,assignment_id:row.id,user_id:userId,bucket_id:'gdwa-work-submissions',object_path:path,original_name:file.name,mime_type:file.type,file_size:file.size});
    if(metadataError)throw new Error('The file uploaded, but its attachment record could not be saved: '+metadataError.message);
    setUploadProgress(p=>({...p,[row.id]:Math.round(((i+1)/files.length)*100)}));
   }
   const {error:assignmentError}=await supabase.from('gdwa_work_assignments').update({status:'submitted',updated_at:new Date().toISOString()}).eq('id',row.id);
   if(assignmentError)throw assignmentError;
   setSubmissionText(p=>({...p,[row.id]:''}));setSubmissionLinks(p=>({...p,[row.id]:''}));setSelectedFiles(p=>({...p,[row.id]:[]}));setUploadProgress(p=>({...p,[row.id]:100}));
   setMessage('Your work and attachments have been submitted for review.');
   await load();
  }catch(e){setError(e.message||'Could not submit your work.');}
  finally{setBusy(false);}
 }
 async function reviewSubmission(row,submission,status){
  setBusy(true);setError('');setMessage('');
  const note=String(reviewNotes[submission.id]??submission.review_notes??'').trim();
  // Update only the selected submission. Other submissions, including rejected
  // submissions, retain their own independent review statuses and feedback.
  const {error:e}=await supabase.from('gdwa_assignment_submissions').update({status,review_notes:note||null,reviewed_at:new Date().toISOString()}).eq('id',submission.id);
  if(e){setError(e.message);setBusy(false);return;}
  if(status==='revision_requested'&&!['cancelled','completed','accepted'].includes(row.status)){
   const {error:assignmentError}=await supabase.from('gdwa_work_assignments').update({status:'revision_requested',updated_at:new Date().toISOString()}).eq('id',row.id);
   if(assignmentError){setError(assignmentError.message);setBusy(false);return;}
  }else if(status==='accepted'&&!['cancelled','completed'].includes(row.status)){
   const {error:assignmentError}=await supabase.from('gdwa_work_assignments').update({status:'accepted',updated_at:new Date().toISOString()}).eq('id',row.id);
   if(assignmentError){setError(assignmentError.message);setBusy(false);return;}
  }else if(['assigned','submitted'].includes(row.status)){
   const {error:assignmentError}=await supabase.from('gdwa_work_assignments').update({status:'under_review',updated_at:new Date().toISOString()}).eq('id',row.id);
   if(assignmentError){setError(assignmentError.message);setBusy(false);return;}
  }
  setMessage(status==='accepted'?'Submission accepted and the assignment marked accepted. You can separately mark it completed after final close-out.':'Submission review saved. Other submission decisions remain unchanged.');await load();
  setBusy(false);
 }
 async function savePayment(row){
  const current=paymentForms[row.id]||{};
  const existing=payments.find(p=>p.assignment_id===row.id);
  const amount=current.amount??existing?.amount??row.agreed_amount??'';
  if(amount===''||!Number.isFinite(Number(amount))||Number(amount)<0){setError('Enter a valid agreed payment amount before saving a payment record.');return;}
  const nextStatus=current.status||existing?.status||'pending';
  const reference=String(current.reference??existing?.payment_reference??'').trim();
  const note=String(current.note??existing?.payment_note??'').trim();
  if(nextStatus==='paid'&&(!current.confirmPaid||!reference)){setError('To mark this payment as paid, tick the confirmation box and enter the transaction reference after verifying receipt.');return;}
  if(nextStatus==='paid'&&!window.confirm('Confirm that payment has actually been received before saving this payment as PAID. Continue?'))return;
  if(nextStatus==='cancelled'&&!window.confirm('Cancel this payment record? It will not be recorded as paid. Continue?'))return;
  setBusy(true);setError('');setMessage('');
  const {error:e}=await supabase.from('gdwa_assignment_payments').upsert({assignment_id:row.id,user_id:row.user_id,amount:Number(amount),currency:String(current.currency||row.currency||'USD').toUpperCase(),status:nextStatus,payment_reference:reference||null,payment_note:note||null,paid_at:nextStatus==='paid'?(existing?.paid_at||new Date().toISOString()):null,updated_at:new Date().toISOString()},{onConflict:'assignment_id'});
  if(e)setError(e.message);else{setPaymentForms(p=>({...p,[row.id]:{...p[row.id],confirmPaid:false}}));setMessage('Payment record saved. A “paid” status should only be selected after payment is confirmed.');await load();}
  setBusy(false);
 }
 const myAssignments=assignments.filter(x=>x.user_id===userId);
 const myOnboarding=onboarding.filter(x=>x.user_id===userId);

 return <section className="gdwa-work-centre">
  <div className="gdwa-work-heading"><div><div className="eyebrow dark">MEMBER DEVELOPMENT & WORK</div><h2>Onboarding &amp; <em>Work Centre</em></h2><p>Complete your next steps, follow specific assignments and review any recorded payment terms.</p></div><button className="outline-dark" type="button" onClick={load} disabled={busy}>{busy?'Refreshing…':'Refresh'}</button></div>
  {message&&<p className="gdwa-work-message" role="status">{message}</p>}{error&&<p className="gdwa-work-error" role="alert">{error}</p>}
  {isAdmin&&<div className="gdwa-work-admin-form"><div className="eyebrow dark">CREATE A SPECIFIC WORK ASSIGNMENT</div><h3>Assign work to an approved member</h3><form onSubmit={createAssignment}>
   <label>Approved application<select required value={form.application_id} onChange={e=>setForm(p=>({...p,application_id:e.target.value}))}><option value="">Select an approved application</option>{approvedApps.map(a=><option key={a.id} value={a.id}>{a.member?.full_name||a.member?.email||'GDWA member'} · {a.id.slice(0,8)}</option>)}</select></label>
   <label>Assignment title<input required value={form.title} onChange={e=>setForm(p=>({...p,title:e.target.value}))} placeholder="e.g. Prepare three social media posts"/></label>
   <label>Work description<textarea required rows="3" value={form.description} onChange={e=>setForm(p=>({...p,description:e.target.value}))} placeholder="Describe the actual work, deliverables and expected outcome."/></label>
   <label>Requirements / deliverables<textarea rows="2" value={form.requirements} onChange={e=>setForm(p=>({...p,requirements:e.target.value}))} placeholder="File format, quality standard, submission method…"/></label>
   <div className="gdwa-work-fields"><label>Deadline *<input required type="date" value={form.deadline} onChange={e=>setForm(p=>({...p,deadline:e.target.value}))}/></label><label>Currency<input maxLength="3" value={form.currency} onChange={e=>setForm(p=>({...p,currency:e.target.value}))}/></label><label>Agreed amount (optional)<input type="number" min="0" step="0.01" value={form.agreed_amount} onChange={e=>setForm(p=>({...p,agreed_amount:e.target.value}))}/></label></div>
   <button className="gold" disabled={busy}>{busy?'Saving…':'Create assignment'}</button><p className="gdwa-work-footnote">Only create an assignment after the scope, deadline and payment terms have been agreed. Leave the amount blank if no payment has been agreed.</p>
  </form></div>}
  {!isAdmin&&<><div className="gdwa-work-subheading"><h3>My onboarding</h3><p>These steps help you understand the approved opportunity. Completion does not mean a job or payment is guaranteed.</p></div>{myOnboarding.length?myOnboarding.map(row=><article className="gdwa-onboarding-card" key={row.application_id}><b>Approved application onboarding</b><p>{row.instructions}</p><div className="gdwa-checklist">{CHECKLIST.map((item,i)=><label key={i}><input type="checkbox" checked={(row.completed_steps||[]).includes(i)} onChange={e=>saveChecklist(row,i,e.target.checked)}/><span>{item}</span></label>)}</div><small>Onboarding: {label(row.onboarding_status)}</small></article>):<p className="gdwa-work-empty">No approved application onboarding is available yet. Once an application is approved, your next steps will appear here.</p>}</>}
  <div className="gdwa-work-subheading"><h3>{isAdmin?'Work assignments':'My work assignments'}</h3><p>{isAdmin?'Review assigned work, submissions and payment records.':'Only specific assignments shown here represent work allocated to your account.'}</p></div>
  {assignments.length?assignments.filter(x=>isAdmin||x.user_id===userId).map(row=>{
   const subs=submissions.filter(s=>s.assignment_id===row.id);
   const latestSubmission=[...subs].sort((x,y)=>new Date(y.submitted_at)-new Date(x.submitted_at))[0];
   // A member can submit work but cannot directly update assignment rows under RLS.
   // Reflect the latest submission state until an administrator records the assignment decision.
   const displayAssignmentStatus=row.status==='assigned'&&latestSubmission?.status==='submitted'?'submitted':row.status==='assigned'&&latestSubmission?.status==='under_review'?'under_review':row.status;
   const payment=payments.find(p=>p.assignment_id===row.id);
   return <article className="gdwa-assignment-card" key={row.id}><div className="gdwa-assignment-top"><div><small>{row.currency} {row.agreed_amount===null?'Payment not agreed':Number(row.agreed_amount).toFixed(2)}{isAdmin&&row.member? ' · '+(row.member.full_name||row.member.email||'GDWA member'):''}</small><h3>{row.title}</h3></div><span className="gdwa-assignment-status">{label(displayAssignmentStatus)}</span></div><p>{row.description}</p>{row.requirements&&<p><b>Requirements:</b> {row.requirements}</p>}<p><b>Deadline:</b> {date(row.deadline)}</p>{payment&&<div className="gdwa-work-payment-member"><b>Payment record:</b> {payment.currency} {Number(payment.amount).toFixed(2)} · <strong>{label(payment.status)}</strong>{payment.payment_reference&&<small>Reference: {payment.payment_reference}</small>}{payment.payment_note&&<small>{payment.payment_note}</small>}</div>}{subs.length>0&&<div className="gdwa-work-submission-list"><b>Work submissions</b>{subs.map(s=><article key={s.id}><small>{new Date(s.submitted_at).toLocaleString()} · {label(s.status)}</small><p>{s.submission_text}</p>{s.attachment_url&&<a href={s.attachment_url} target="_blank" rel="noreferrer">Open attachment ↗</a>}{attachments.filter(file=>file.submission_id===s.id).map(file=><div className="gdwa-submission-file" key={file.id}>{file.signed_url&&file.mime_type.startsWith('image/')?<a href={file.signed_url} target="_blank" rel="noreferrer"><img src={file.signed_url} alt={file.original_name}/></a>:file.signed_url&&file.mime_type.startsWith('video/')?<video src={file.signed_url} controls preload="metadata"/>:<a href={file.signed_url||'#'} target="_blank" rel="noreferrer">{file.original_name} · {Math.max(1,Math.round(file.file_size/1024))} KB ↗</a>}</div>)}{s.review_notes&&<p><b>Review note:</b> {s.review_notes}</p>}{isAdmin&&<div className="gdwa-work-review"><textarea rows="2" value={reviewNotes[s.id]??s.review_notes??''} onChange={e=>setReviewNotes(p=>({...p,[s.id]:e.target.value}))} placeholder="Review feedback for the member"/><select value={s.status} onChange={e=>reviewSubmission(row,s,e.target.value)}>{['under_review','accepted','revision_requested','rejected'].map(v=><option key={v} value={v}>{label(v)}</option>)}</select></div>}</article>)}</div>}{isAdmin?<div className="gdwa-work-admin-controls"><label>Assignment status<select value={displayAssignmentStatus} onChange={e=>updateAssignment(row,{status:e.target.value})}>{ASSIGNMENT_STATUSES.map(s=><option key={s} value={s}>{label(s)}</option>)}</select></label><div className="gdwa-work-payment"><b>Payment record</b><input type="number" min="0" step="0.01" placeholder="Amount" value={paymentForms[row.id]?.amount??payment?.amount??row.agreed_amount??''} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],amount:e.target.value}}))}/><input maxLength="3" placeholder="Currency" value={paymentForms[row.id]?.currency??payment?.currency??row.currency??'USD'} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],currency:e.target.value}}))}/><select value={paymentForms[row.id]?.status??payment?.status??'pending'} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],status:e.target.value,confirmPaid:e.target.value==='paid'?p[row.id]?.confirmPaid:false}}))}>{PAYMENT_STATUSES.map(s=><option key={s} value={s}>{label(s)}</option>)}</select><input placeholder="Payment reference" value={paymentForms[row.id]?.reference??payment?.payment_reference??''} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],reference:e.target.value}}))}/><input placeholder="Payment note / confirmation details" value={paymentForms[row.id]?.note??payment?.payment_note??''} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],note:e.target.value}}))}/><label className="gdwa-payment-confirm"><input type="checkbox" checked={!!paymentForms[row.id]?.confirmPaid} onChange={e=>setPaymentForms(p=>({...p,[row.id]:{...p[row.id],confirmPaid:e.target.checked}}))}/> I confirm this payment has actually been received.</label><button className="outline-dark" type="button" onClick={()=>savePayment(row)} disabled={busy}>Save payment record</button></div></div>:['completed','cancelled'].includes(row.status)?<p className="gdwa-work-empty">This assignment is {label(row.status).toLowerCase()}. New submissions are closed.</p>:<><a href={'/?upload='+encodeURIComponent(row.id)} style={{display:'inline-block',margin:'4px 0 14px',padding:'11px 14px',border:'1px solid #b68a32',borderRadius:9,color:'#17243a',fontWeight:700,textDecoration:'none'}}>Open dedicated mobile upload page →</a><label className="gdwa-work-submit">Submit completed work<textarea rows="3" value={submissionText[row.id]||''} onChange={e=>setSubmissionText(p=>({...p,[row.id]:e.target.value}))} placeholder="Describe your completed work."/></label><label className="gdwa-work-submit">Paste a file sharing link (Google Drive, Dropbox, OneDrive, etc.)<input type="url" value={submissionLinks[row.id]||''} onChange={e=>setSubmissionLinks(p=>({...p,[row.id]:e.target.value}))} placeholder="https://…"/></label><small className="gdwa-work-footnote">For Google Drive, set General access to “Anyone with the link” and Viewer before submitting. The reviewer will open the link directly.</small><div className="gdwa-work-file-input"><b>Add work files</b><small className="gdwa-native-picker-instruction">Tap the native Choose files control below, select your files, then confirm with Open or Done.</small><input className="gdwa-native-file-picker" ref={node=>{if(node){fileInputRefs.current[row.id]=node;}else{delete fileInputRefs.current[row.id];}}} onChange={event=>handleFileSelection(row.id,event)} onInput={event=>handleFileSelection(row.id,event)} id={'gdwa-work-files-'+row.id} name="work-attachments" type="file" multiple accept="image/*,.pdf,application/pdf,video/mp4,video/quicktime,video/webm" aria-label="Choose images, PDF documents or videos from your device"/><button type="button" className="outline-dark" onClick={()=>openAlternatePhonePicker(row.id)} disabled={busy}>Try alternate phone picker</button><button type="button" className="outline-dark" onClick={()=>checkNativeFileList(row.id)} disabled={busy}>Check selected files</button><small>Select up to 10 files. You can add files in multiple selections. Maximum 50 MB each.</small>{(selectedFiles[row.id]||[]).length>0?<div className="gdwa-work-selected-files" role="status" aria-live="polite"><b>{selectedFiles[row.id].length} file(s) selected</b>{(selectedFiles[row.id]||[]).map((file,i)=><div className="gdwa-work-file-row" key={i}><small>{file.name} · {Math.max(1,Math.round(file.size/1024))} KB</small><button type="button" className="gdwa-file-remove" onClick={()=>setSelectedFiles(p=>({...p,[row.id]:(p[row.id]||[]).filter((_,n)=>n!==i)}))} disabled={busy} aria-label={'Remove '+file.name}>Remove</button></div>)}</div>:<small className="gdwa-work-file-hint" aria-live="polite">No files selected. Tap Choose files and select an image, PDF or video from your device.</small>}{busy&&<small role="status">Upload progress: {uploadProgress[row.id]||0}%</small>}</div><button className="gold" type="button" onClick={()=>submitWork(row)} disabled={busy}>{busy?'Submitting…':'Submit work for review'}</button><p className="gdwa-work-footnote">Submission is recorded for review. Payment depends on the agreed terms and confirmation by the responsible provider.</p></>}</article>
  }):<p className="gdwa-work-empty">{isAdmin?'No work assignments have been created yet.':'No specific work assignments have been allocated to you yet.'}</p>}
  <p className="gdwa-work-disclaimer">GDWA records workflow information supplied by its administrators and providers. It does not itself guarantee employment, assignment availability, earnings or payment.</p>
 </section>;
}
