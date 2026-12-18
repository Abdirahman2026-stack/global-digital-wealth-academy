import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_BODY_CHARS = 512_000;
const FETCH_TIMEOUT_MS = 12_000;

type Opportunity = {
  id: string;
  title: string;
  source_url: string | null;
  application_url: string | null;
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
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

function safePublicHttpsUrl(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return false;
  return true;
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function normalizePage(value: string) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_BODY_CHARS);
}

function classify(status: number, text: string, redirected: boolean) {
  if (redirected) return { signal: "redirect_review", detail: "The official URL redirected. Check the destination manually before changing the listing." };
  if (status < 200 || status >= 400) return { signal: "http_error", detail: `The source returned HTTP ${status}. Check whether the provider page moved or closed.` };
  if (/applications? (are )?(now )?closed|no longer accepting applications|position has been filled|vacancy (is )?closed|deadline has passed|recruitment has closed|applications? have closed/i.test(text)) {
    return { signal: "possible_closed", detail: "The page contains wording that may indicate applications have closed. Human confirmation is required." };
  }
  if (/applications? (are )?(now )?open|accepting applications|apply now|submit (an )?application|apply for this (role|position|opportunity)/i.test(text)) {
    return { signal: "possible_open", detail: "The page contains wording associated with an open application route. This is not proof that the provider is accepting applications." };
  }
  return { signal: "reachable", detail: "The source responded successfully. No reliable application-status wording was detected." };
}

async function addAlert(opportunityId: string, type: string, severity: string, detail: string) {
  const query = `opportunity_monitoring_alerts?select=id&opportunity_id=eq.${opportunityId}&alert_type=eq.${type}&resolved_at=is.null&limit=1`;
  const existing = await db(query);
  if (existing?.length) return false;
  await db("opportunity_monitoring_alerts", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ opportunity_id: opportunityId, alert_type: type, severity, detail }),
  });
  return true;
}

async function checkUrl(opportunity: Opportunity, kind: "provider_source" | "application_page", rawUrl: string) {
  const started = Date.now();
  if (!safePublicHttpsUrl(rawUrl)) {
    const result = { signal: "fetch_failed", detail: "URL was skipped because it is not a permitted public HTTPS address." };
    await db("opportunity_source_checks", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        opportunity_id: opportunity.id, source_kind: kind, checked_url: rawUrl,
        source_signal: result.signal, signal_detail: result.detail, duration_ms: Date.now() - started,
      }),
    });
    await addAlert(opportunity.id, "source_fetch_failed", "warning", result.detail);
    return result.signal;
  }

  let status: number | null = null;
  let finalUrl: string | null = null;
  let etag: string | null = null;
  let lastModified: string | null = null;
  let fingerprint: string | null = null;
  let signal = "fetch_failed";
  let detail = "The source could not be fetched.";
  let changed = false;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const response = await fetch(rawUrl, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: { "User-Agent": "GDWA-Opportunity-Monitor/1.0 (+https://global-digital-wealth-academy.vercel.app)", "Accept": "text/html,application/xhtml+xml,text/plain,application/json;q=0.8,*/*;q=0.2" },
    });
    clearTimeout(timeout);
    status = response.status;
    finalUrl = response.url || rawUrl;
    etag = response.headers.get("etag");
    lastModified = response.headers.get("last-modified");
    const redirected = status >= 300 && status < 400;
    const contentType = response.headers.get("content-type") || "";
    let normalized = "";
    if (!redirected && status >= 200 && status < 400 && /text\/html|text\/plain|application\/json|application\/xhtml/i.test(contentType)) {
      const length = Number(response.headers.get("content-length") || 0);
      if (!length || length <= 2_000_000) {
        const body = await response.text();
        normalized = normalizePage(body);
        if (normalized) fingerprint = await sha256(normalized);
      }
    }
    const classification = classify(status, normalized, redirected);
    signal = classification.signal;
    detail = classification.detail;

    const prior = await db(`opportunity_source_checks?select=content_fingerprint&opportunity_id=eq.${opportunity.id}&source_kind=eq.${kind}&content_fingerprint=not.is.null&order=checked_at.desc&limit=1`);
    if (fingerprint && prior?.[0]?.content_fingerprint) changed = fingerprint !== prior[0].content_fingerprint;

    await db("opportunity_source_checks", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        opportunity_id: opportunity.id, source_kind: kind, checked_url: rawUrl,
        http_status: status, final_url: finalUrl, response_etag: etag,
        response_last_modified: lastModified, content_fingerprint: fingerprint,
        source_signal: signal, signal_detail: detail, changed_since_last_check: changed,
        duration_ms: Date.now() - started,
      }),
    });

    if (signal === "possible_closed") await addAlert(opportunity.id, "source_review_candidate", "urgent", `${kind}: ${detail}`);
    else if (signal === "http_error") await addAlert(opportunity.id, "source_http_error", "warning", `${kind}: ${detail}`);
    else if (signal === "redirect_review") await addAlert(opportunity.id, "source_http_error", "warning", `${kind}: ${detail}`);
    else if (signal === "fetch_failed") await addAlert(opportunity.id, "source_fetch_failed", "warning", `${kind}: ${detail}`);
    if (changed) await addAlert(opportunity.id, "source_content_changed", "info", `${kind}: The source page content changed since the previous check. Review the current provider page; GDWA has not changed the listing.`);
    return signal;
  } catch (error) {
    detail = error instanceof Error ? error.message.slice(0, 400) : "Unknown fetch error";
    await db("opportunity_source_checks", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        opportunity_id: opportunity.id, source_kind: kind, checked_url: rawUrl,
        http_status: status, final_url: finalUrl, response_etag: etag,
        response_last_modified: lastModified, source_signal: "fetch_failed",
        signal_detail: detail, duration_ms: Date.now() - started,
      }),
    });
    await addAlert(opportunity.id, "source_fetch_failed", "warning", `${kind}: ${detail}`);
    return "fetch_failed";
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const supplied = req.headers.get("x-gdwa-monitor-key") || "";
    if (!supplied || !PROJECT_URL || !SERVICE_KEY) return json({ error: "Unauthorized" }, 401);
    const [config] = await db("gdwa_monitor_config?select=secret_hash&active=eq.true&limit=1");
    if (!config?.secret_hash || await sha256(supplied) !== config.secret_hash) return json({ error: "Unauthorized" }, 401);

    const opportunities: Opportunity[] = await db("opportunities?select=id,title,source_url,application_url&is_published=eq.true&archived_at=is.null&order=created_at.desc&limit=40");
    let checked = 0;
    const signals: Record<string, number> = {};
    for (const opportunity of opportunities) {
      const targets = new Map<string, "provider_source" | "application_page">();
      if (opportunity.source_url) targets.set(opportunity.source_url, "provider_source");
      if (opportunity.application_url) targets.set(opportunity.application_url, targets.has(opportunity.application_url) ? "provider_source" : "application_page");
      for (const [url, kind] of targets) {
        const signal = await checkUrl(opportunity, kind, url);
        signals[signal] = (signals[signal] || 0) + 1;
        checked++;
      }
    }
    return json({ success: true, opportunities: opportunities.length, urls_checked: checked, signals, completed_at: new Date().toISOString() });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected monitoring error" }, 500);
  }
});
