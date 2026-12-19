import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_FEED_BYTES = 1_000_000;
const TIMEOUT_MS = 12_000;

function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  const allowed = origin === "https://global-digital-wealth-academy.vercel.app" ||
    (origin.startsWith("https://") && origin.endsWith("-infomcsjc-7477.vercel.app"));
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-gdwa-monitor-key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(data: unknown, status = 200, req?: Request) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(req ? corsHeaders(req) : {}) } });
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
 const t = title.toLowerCase(), all = (title + " " + summary).toLowerCase();
 if (/affiliate|publisher|referral|commission/.test(t)) return "Affiliate Marketplace";
 if (/investment|investor|financial literacy|finance course/.test(t)) return "Investment Education";
 if (/grant|funding|startup|entrepreneur|business support|innovation/.test(all)) return "Entrepreneurship";
 if (/artificial intelligence|\bai\b|data annotat|machine learning|\bnlp\b|voice recording|speech contributor|information technology manager|ict manager|software engineer|data scientist/.test(all)) return "AI Business Centre";
 if (/marketing|communications|social media|content creator|media officer|communication officer/.test(t)) return "Digital Marketing";
 if (/freelanc|remote|work from home|home-based|online work|virtual assistant/.test(all)) return "Freelancing & Remote Work";
 if (/intern|volunteer|consultant|job|career|work|programme officer|driver|coordinator|technical officer|assistant/.test(t)) return "Freelancing & Remote Work";
 return pillars?.[0] || "Freelancing & Remote Work";
}
function groupingKey(title: string, summary: string) {
 const text = title + " " + summary;
 const patterns = [/\bJob ID\s*[:#]?\s*(\d{4,})\b/i, /\bVacancy(?: no\.?| number)?\s*[:#]?\s*([A-Z0-9/.-]{5,})\b/i, /\bNo\.?\s+du\s+poste\s*[:#]?\s*([A-Z0-9/.-]{5,})\b/i, /\bNúmero de la vacante\s*[:#]?\s*([A-Z0-9/.-]{5,})\b/i];
 for (const pattern of patterns) { const m = text.match(pattern); if (m?.[1]) return "ilo:" + m[1].toLowerCase().replace(/[^a-z0-9]/g, ""); }
 return "";
}
function inferWorkMode(title: string, summary: string) {
 const text = (title + " " + summary).toLowerCase();
 if (/fully remote|100% remote|remote position|remote work|home-based|home based|work from home/.test(text)) return "remote";
 if (/hybrid|partly remote/.test(text)) return "hybrid";
 if (/on-site|onsite|office-based|based in|duty station|location:|lieu d'affectation|lugar de destino/.test(text)) return "on-site";
 return "not specified";
}
function inferEligibility(title: string, summary: string, country: string) {
 const text = (title + " " + summary).toLowerCase();
 if (/only (?:be )?(?:a )?(?:citizen|national|resident)s? of|must be (?:a )?(?:citizen|national|resident)|only nationals|only ugandan|only kenyan|only offer a contract to persons who are|local recruitment and eligibility criteria/.test(text)) return "restricted_nationality_or_local";
 if (/external candidates|international applicants|worldwide|all nationalities/.test(text)) return "international_or_external";
 if (country && country.toLowerCase() !== "worldwide") return "location_specific_review";
 return "not assessed";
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
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin") || "";
    const allowed = origin === "https://global-digital-wealth-academy.vercel.app" ||
      (origin.startsWith("https://") && origin.endsWith("-infomcsjc-7477.vercel.app"));
    return new Response(allowed ? "ok" : "Origin not allowed", { status: allowed ? 204 : 403, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, req);
  try {
    if (!PROJECT_URL || !SERVICE_KEY || !(await authorized(req))) return json({ error: "Administrator authorization required." }, 401, req);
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
          const group = groupingKey(title, textContent);
          const existing = await db(`opportunities?select=id&or=(source_url.eq.${encodeURIComponent(url)},application_url.eq.${encodeURIComponent(url)})&limit=1`);
          const grouped = group ? await db(`gdwa_discovered_candidates?select=id&grouping_key=eq.${encodeURIComponent(group)}&canonical_url=neq.${encodeURIComponent(url)}&order=first_seen_at.asc&limit=1`) : [];
          const duplicateCandidate = (grouped || []).find((row: { id: string }) => row.id);
          const country = source.country_scope || "Worldwide";
          const payload: Record<string, unknown> = {
            source_id: source.id, title, provider: source.name, summary: textContent || null,
            source_url: url, application_url: url, canonical_url: url,
            category: inferCategory(title, textContent, source.pillars || []),
            country, evidence: textContent.slice(0, 1200) || null,
            content_hash: hash, grouping_key: group || null,
            work_mode: inferWorkMode(title, textContent),
            eligibility_flag: inferEligibility(title, textContent, country),
            last_seen_at: new Date().toISOString(),
            ...(existing?.[0]?.id ? { status: "duplicate", duplicate_opportunity_id: existing[0].id } : {}),
            ...(!existing?.[0]?.id && duplicateCandidate ? { status: "duplicate", duplicate_candidate_id: duplicateCandidate.id } : {}),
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
    return json({ success: true, ...summary, completed_at: new Date().toISOString() }, 200, req);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected discovery error" }, 500, req);
  }
});
