import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_FEED_BYTES = 1_000_000;
const TIMEOUT_MS = 12_000;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
async function db(path: string, init: RequestInit = {}) {
  const response = await fetch(`${PROJECT_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Database request failed (${response.status}): ${body.slice(0, 350)}`);
  return body ? JSON.parse(body) : null;
}
async function sha(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeUrl(raw: string) {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    if (u.protocol !== "https:" || u.username || u.password || !h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:")) return false;
    return true;
  } catch { return false; }
}
function decode(value: string) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
function tag(block: string, names: string[]) {
  for (const name of names) {
    const match = block.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}\\s*>`, "i"));
    if (match?.[1]) return decode(match[1]);
  }
  return "";
}
function canonical(raw: string) {
  const u = new URL(raw);
  ["utm_source","utm_medium","utm_campaign","utm_term","utm_content","fbclid","gclid"].forEach((k) => u.searchParams.delete(k));
  u.hash = "";
  return u.toString().replace(/\/$/, "");
}
function inferCategory(title: string, summary: string, pillars: string[]) {
 const t = title.toLowerCase();
 if (/affiliate|publisher|referral|commission/.test(t)) return "Affiliate Marketplace";
 if (/investment|investor|financial literacy|finance course/.test(t)) return "Investment Education";
 if (/grant|funding|startup|entrepreneur|business support|innovation/.test(t)) return "Entrepreneurship";
 if (/artificial intelligence|\bai\b|data annotat|machine learning|\bnlp\b|voice recording|speech contributor/.test(t)) return "AI Business Centre";
 if (/marketing|communications|social media|content creator|media officer/.test(t)) return "Digital Marketing";
 if (/freelanc|remote|intern|volunteer|consultant|job|career|work|information technology|programme officer|driver/.test(t)) return "Freelancing & Remote Work";
 const s = summary.toLowerCase();
 if (/grant|funding|startup|entrepreneur|business support|innovation/.test(s)) return "Entrepreneurship";
 return pillars?.[0] || "Freelancing & Remote Work";
}
function parseItems(xml: string) {
  const blocks = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => m[2]);
  return blocks.map((block) => {
    const title = tag(block, ["title"]);
    let link = tag(block, ["link"]);
    if (!link) {
      const href = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?\s*>/i);
      link = href?.[1] || "";
    }
    const summary = tag(block, ["description","summary","content","encoded"]);
    const date = tag(block, ["pubDate","published","updated","date"]);
    return { title, link, summary: summary.slice(0, 5000), date };
  }).filter((x) => x.title && x.link);
}
async function authorized(req: Request) {
  const supplied = req.headers.get("x-gdwa-monitor-key") || "";
  if (supplied) {
    const [config] = await db("gdwa_monitor_config?select=secret_hash&active=eq.true&limit=1");
    if (config?.secret_hash && await sha(supplied) === config.secret_hash) return true;
  }
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const response = await fetch(`${PROJECT_URL}/auth/v1/user`, { headers: { Authorization: auth, apikey: Deno.env.get("SUPABASE_ANON_KEY") || "" } });
  if (!response.ok) return false;
  const user = await response.json();
  const rows = await db(`profiles?select=role&id=eq.${encodeURIComponent(user.id)}&limit=1`);
  return rows?.[0]?.role === "admin";
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    if (!PROJECT_URL || !SERVICE_KEY || !(await authorized(req))) return json({ error: "Administrator authorization required." }, 401);
    const sources = await db("gdwa_discovery_sources?select=*&enabled=eq.true&order=last_checked_at.asc.nullsfirst&limit=40");
    const summary = { sources_checked: 0, items_seen: 0, candidates_created_or_refreshed: 0, skipped: 0, errors: [] as string[] };
    for (const source of sources || []) {
      if (!safeUrl(source.feed_url)) { summary.skipped++; continue; }
      if (source.last_checked_at && Date.now() - new Date(source.last_checked_at).getTime() < Number(source.cadence_hours || 24) * 3600000) continue;
      summary.sources_checked++;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        const response = await fetch(source.feed_url, { redirect: "manual", signal: controller.signal, headers: { "User-Agent": "GDWA-Discovery/1.0 (+https://global-digital-wealth-academy.vercel.app)", "Accept": "application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.2" } });
        clearTimeout(timer);
        if (!response.ok || response.status >= 300) throw new Error(`Feed returned HTTP ${response.status}; redirects and errors require source review.`);
        const length = Number(response.headers.get("content-length") || 0);
        if (length > MAX_FEED_BYTES) throw new Error("Feed exceeds the 1 MB processing limit.");
        const xml = await response.text();
        if (xml.length > MAX_FEED_BYTES) throw new Error("Feed exceeds the 1 MB processing limit.");
        const items = parseItems(xml).slice(0, 60);
        let saved = 0;
        for (const item of items) {
          if (!safeUrl(item.link)) { summary.skipped++; continue; }
          const url = canonical(item.link);
          const title = item.title.slice(0, 220);
          const textContent = item.summary.slice(0, 5000);
          const hash = await sha(`${title.toLowerCase()}|${url}`);
          const existing = await db(`opportunities?select=id&or=(source_url.eq.${encodeURIComponent(url)},application_url.eq.${encodeURIComponent(url)})&limit=1`);
          const payload: Record<string, unknown> = {
            source_id: source.id, title, provider: source.name, summary: textContent || null,
            source_url: url, application_url: url, canonical_url: url,
            category: inferCategory(title, textContent, source.pillars || []),
            country: source.country_scope || "Worldwide", evidence: textContent.slice(0, 1200) || null,
            content_hash: hash, last_seen_at: new Date().toISOString(),
            ...(existing?.[0]?.id ? { status: "duplicate", duplicate_opportunity_id: existing[0].id } : {}),
          };
          const rows = await db("gdwa_discovered_candidates?on_conflict=canonical_url", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=representation" },
            body: JSON.stringify(payload),
          });
          if (rows?.length) saved++;
          summary.items_seen++;
        }
        await db(`gdwa_discovery_sources?id=eq.${source.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_checked_at: new Date().toISOString(), last_status: "success", last_result_count: saved, last_error: null, updated_at: new Date().toISOString() }) });
        summary.candidates_created_or_refreshed += saved;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 350) : "Unknown feed error";
        summary.errors.push(`${source.name}: ${message}`);
        await db(`gdwa_discovery_sources?id=eq.${source.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_checked_at: new Date().toISOString(), last_status: "error", last_error: message, updated_at: new Date().toISOString() }) });
      }
    }
    return json({ success: true, ...summary, completed_at: new Date().toISOString() });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected discovery error" }, 500);
  }
});
