import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const EMAIL_FROM = Deno.env.get("GDWA_EMAIL_FROM") || "";
const APP_URL = "https://global-digital-wealth-academy.vercel.app";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function db(path: string, init: RequestInit = {}) {
  const response = await fetch(`${PROJECT_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Database request failed (${response.status}): ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || char));
}

function eventLabel(type: string) {
  if (type === "assigned") return "An alert has been assigned to you";
  if (type === "due_reminder") return "GDWA alert review reminder";
  return "New GDWA monitoring alert";
}

function subjectFor(type: string, title: string) {
  if (type === "assigned") return `GDWA task assigned: ${title}`;
  if (type === "due_reminder") return `GDWA review deadline: ${title}`;
  return `GDWA monitoring alert: ${title}`;
}

async function sendEmail(to: string, subject: string, html: string, textBody: string, idempotencyKey: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, html, text: textBody }),
  });
  const body = await response.text();
  let parsed: Record<string, unknown> = {};
  try { parsed = body ? JSON.parse(body) : {}; } catch { /* provider error text */ }
  if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}: ${body.slice(0, 500)}`);
  return String(parsed.id || "");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const supplied = req.headers.get("x-gdwa-monitor-key") || "";
    if (!supplied || !PROJECT_URL || !SERVICE_KEY) return json({ error: "Unauthorized" }, 401);
    const [config] = await db("gdwa_monitor_config?select=secret_hash&active=eq.true&limit=1");
    if (!config?.secret_hash || await sha256(supplied) !== config.secret_hash) return json({ error: "Unauthorized" }, 401);

    if (!RESEND_API_KEY || !EMAIL_FROM) {
      return json({ success: true, delivery_enabled: false, reason: "RESEND_API_KEY and GDWA_EMAIL_FROM must be configured as Supabase Edge Function secrets. Queue retained." });
    }

    const now = new Date();
    const reminderCutoff = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const dueAlerts = await db(`opportunity_monitoring_alerts?select=id,due_at,assigned_to,status&due_at=not.is.null&due_at=lte.${encodeURIComponent(reminderCutoff)}&status=neq.resolved&limit=200`);
    const prefs = await db("gdwa_admin_email_preferences?select=user_id,email,enabled,notify_due_reminders&enabled=eq.true&notify_due_reminders=eq.true");
    const prefByUser = new Map((prefs || []).map((p: any) => [p.user_id, p]));
    const utcDay = now.toISOString().slice(0, 10);
    const reminders = [];
    for (const alert of dueAlerts || []) {
      const recipients = alert.assigned_to ? [prefByUser.get(alert.assigned_to)].filter(Boolean) : (prefs || []);
      for (const pref of recipients as any[]) {
        reminders.push({
          recipient_user_id: pref.user_id,
          recipient_email: pref.email,
          alert_id: alert.id,
          event_type: "due_reminder",
          idempotency_key: `due-reminder:${alert.id}:${pref.user_id}:${utcDay}`,
        });
      }
    }
    if (reminders.length) {
      await db("gdwa_email_delivery_queue?on_conflict=idempotency_key", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(reminders),
      });
    }

    const pending = await db("gdwa_email_delivery_queue?select=id,recipient_user_id,recipient_email,alert_id,event_type,idempotency_key,attempts&status=eq.pending&order=created_at.asc&limit=50");
    let sent = 0;
    let failed = 0;
    for (const item of pending || []) {
      try {
        const [preference] = await db(`gdwa_admin_email_preferences?select=email,enabled,notify_new_alert,notify_assignment,notify_due_reminders&user_id=eq.${item.recipient_user_id}&limit=1`);
        const preferenceField = item.event_type === "assigned" ? "notify_assignment" : item.event_type === "due_reminder" ? "notify_due_reminders" : "notify_new_alert";
        if (!preference || !preference.enabled || !preference[preferenceField]) {
          await db(`gdwa_email_delivery_queue?id=eq.${item.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "failed", attempts: Number(item.attempts || 0) + 1, last_error: "Delivery skipped because this administrator has disabled this notification type." }) });
          continue;
        }
        const [alert] = await db(`opportunity_monitoring_alerts?select=id,alert_type,severity,detail,detected_at,due_at,status,assigned_to,opportunity_id&id=eq.${item.alert_id}&limit=1`);
        if (!alert || alert.status === "resolved") {
          await db(`gdwa_email_delivery_queue?id=eq.${item.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "failed", attempts: Number(item.attempts || 0) + 1, last_error: "Alert no longer requires notification (missing or resolved)." }) });
          continue;
        }
        const [opportunity] = await db(`opportunities?select=id,title,company,source_url,application_url&id=eq.${alert.opportunity_id}&limit=1`);
        const title = opportunity?.title || "Opportunity listing";
        const kind = eventLabel(item.event_type);
        const deadline = alert.due_at ? new Date(alert.due_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }) + " (Kenya time)" : "Not set";
        const detail = String(alert.detail || "An administrator review is required.");
        const source = opportunity?.source_url || opportunity?.application_url || APP_URL;
        const subject = subjectFor(item.event_type, title);
        const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#14243a"><div style="background:#091d35;padding:22px 26px;color:#fff"><div style="font-size:12px;letter-spacing:2px;color:#d6b46d">GLOBAL DIGITAL WEALTH ACADEMY</div><h1 style="font-size:21px;margin:10px 0 0">Administrator notification</h1></div><div style="padding:24px;border:1px solid #e5e9ef"><p style="font-weight:bold;color:#98733a">${escapeHtml(kind)}</p><h2 style="font-size:18px">${escapeHtml(title)}</h2><p>${escapeHtml(detail)}</p><p><b>Alert type:</b> ${escapeHtml(alert.alert_type)}<br><b>Severity:</b> ${escapeHtml(alert.severity)}<br><b>Workflow:</b> ${escapeHtml(alert.status)}<br><b>Review deadline:</b> ${escapeHtml(deadline)}</p><p><a href="${escapeHtml(APP_URL)}" style="display:inline-block;background:#d6b46d;color:#091d35;padding:12px 18px;text-decoration:none;font-weight:bold">Open GDWA Admin Centre</a></p><p style="font-size:12px;color:#66758a">Source reference: <a href="${escapeHtml(source)}">${escapeHtml(source)}</a></p></div><p style="font-size:11px;color:#78869a;text-align:center">This automated signal is advisory. Confirm provider information before changing an opportunity.</p></div>`;
        const textBody = `${kind}\n\nOpportunity: ${title}\n\n${detail}\n\nAlert type: ${alert.alert_type}\nSeverity: ${alert.severity}\nStatus: ${alert.status}\nReview deadline: ${deadline}\n\nOpen GDWA: ${APP_URL}\nSource: ${source}\n\nAutomated signal is advisory; verify before changing a listing.`;
        const providerId = await sendEmail(preference.email, subject, html, textBody, item.idempotency_key);
        await db(`gdwa_email_delivery_queue?id=eq.${item.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "sent", attempts: Number(item.attempts || 0) + 1, provider_message_id: providerId, sent_at: new Date().toISOString(), last_error: null }) });
        sent++;
      } catch (error) {
        const attempts = Number(item.attempts || 0) + 1;
        const isPermanent = attempts >= 5;
        await db(`gdwa_email_delivery_queue?id=eq.${item.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: isPermanent ? "failed" : "pending", attempts, last_error: error instanceof Error ? error.message.slice(0, 700) : "Unknown email delivery error" }) });
        failed++;
      }
    }

    const providerPending = await db("gdwa_provider_email_delivery_queue?select=id,submission_id,recipient_email,event_type,idempotency_key,attempts&status=eq.pending&order=created_at.asc&limit=50");
    let providerSent = 0;
    let providerFailed = 0;
    for (const item of providerPending || []) {
      try {
        const [submission] = await db("gdwa_provider_submissions?select=id,opportunity_title,organisation_name,status,admin_notes,application_url,official_source_url&id=eq." + item.submission_id + "&limit=1");
        if (!submission) {
          await db("gdwa_provider_email_delivery_queue?id=eq." + item.id, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "failed", attempts: Number(item.attempts || 0) + 1, last_error: "Provider submission no longer exists." }) });
          continue;
        }
        const title = String(submission.opportunity_title || "Your opportunity submission");
        const status = String(submission.status || "updated").replaceAll("_", " ");
        const isNote = item.event_type === "review_note";
        const subject = (isNote ? "GDWA reviewer message: " : "GDWA submission update: ") + title;
        const detail = String(submission.admin_notes || "Your GDWA submission has been updated. Sign in to view its review history.");
        const html = '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#14243a"><div style="background:#091d35;padding:22px 26px;color:#fff"><div style="font-size:12px;letter-spacing:2px;color:#d6b46d">GLOBAL DIGITAL WEALTH ACADEMY</div><h1 style="font-size:21px;margin:10px 0 0">Provider submission update</h1></div><div style="padding:24px;border:1px solid #e5e9ef"><p>Your submission for <b>' + escapeHtml(title) + '</b> has a new GDWA review update.</p><p><b>Current status:</b> ' + escapeHtml(status) + '</p><p>' + escapeHtml(detail).replace(/\\n/g, "<br>") + '</p><p><a href="' + APP_URL + '" style="display:inline-block;background:#d6b46d;color:#091d35;padding:12px 18px;text-decoration:none;font-weight:bold">Open GDWA Provider Centre</a></p><p style="font-size:12px;color:#66758a">GDWA review is independent. Approval does not mean an opportunity has been published.</p></div></div>';
        const textBody = "Your GDWA submission has a review update.\\n\\nOpportunity: " + title + "\\nCurrent status: " + status + "\\n\\nReviewer message: " + detail + "\\n\\nSign in to GDWA: " + APP_URL + "\\n\\nApproval does not mean an opportunity has been published.";
        const messageId = await sendEmail(item.recipient_email, subject, html, textBody, item.idempotency_key);
        await db("gdwa_provider_email_delivery_queue?id=eq." + item.id, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "sent", attempts: Number(item.attempts || 0) + 1, provider_message_id: messageId, sent_at: new Date().toISOString(), last_error: null }) });
        providerSent++;
      } catch (error) {
        const attempts = Number(item.attempts || 0) + 1;
        await db("gdwa_provider_email_delivery_queue?id=eq." + item.id, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: attempts >= 5 ? "failed" : "pending", attempts, last_error: error instanceof Error ? error.message.slice(0, 700) : "Unknown provider email delivery error" }) });
        providerFailed++;
      }
    }
\n    return json({ success: true, delivery_enabled: true, reminders_queued: reminders.length, processed: (pending || []).length, sent, failed, provider_processed: (providerPending || []).length, provider_sent: providerSent, provider_failed: providerFailed, completed_at: new Date().toISOString() });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected email dispatch error" }, 500);
  }
});
