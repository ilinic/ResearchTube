import type { Env } from "./types";

export type ResponseMode = "structured" | "compatible";
type Profile = { family: "chatgpt" | "google" | "unknown"; responseMode: ResponseMode };
const compatible: Profile = { family: "unknown", responseMode: "compatible" };
const cache = new Map<string, { profile: Profile; expires: number }>();

// Classification changes only response representation, never authentication or
// tool permissions. Names and user-agent headers alone cannot opt into compaction.
export function classifyRedirects(raw: unknown): Profile {
  let values: unknown = raw;
  if (typeof values === "string") {
    try { values = JSON.parse(values); } catch { return compatible; }
  }
  if (!Array.isArray(values) || !values.length || values.length > 100) return compatible;
  const urls: URL[] = [];
  for (const value of values) {
    if (typeof value !== "string") return compatible;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.port) return compatible;
      urls.push(url);
    } catch { return compatible; }
  }
  // Only the published OpenAI connector callback patterns qualify.
  if (urls.every(u => (u.hostname === "chatgpt.com" || u.hostname === "chat.openai.com") &&
      (u.pathname === "/connector_platform_oauth_redirect" ||
       /^\/connector\/oauth\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) && !u.search && !u.hash))
    return { family: "chatgpt", responseMode: "structured" };
  if (urls.every(u => ["google.com","googleusercontent.com","googleapis.com"].some(
      host => u.hostname === host || u.hostname.endsWith("." + host))))
    return { family: "google", responseMode: "compatible" };
  return compatible;
}

export async function clientResponseProfile(env: Env, clientId: string | null): Promise<Profile> {
  if (!clientId) return compatible;
  const cached = cache.get(clientId);
  if (cached && cached.expires > Date.now()) return cached.profile;
  try {
    const row = await env.DB.prepare('SELECT "redirectUris" FROM "oauthClient" WHERE "clientId" = ? AND COALESCE("disabled", 0) = 0')
      .bind(clientId).first<{ redirectUris: string }>();
    const profile = classifyRedirects(row?.redirectUris);
    if (row) {
      cache.delete(clientId);
      cache.set(clientId, { profile, expires: Date.now() + 300_000 });
      while (cache.size > 256) cache.delete(cache.keys().next().value!);
    }
    return profile;
  } catch {
    // A classification failure must never force reauthorization or block a tool.
    return compatible;
  }
}

// Compatibility fallback also handles a pre-upgrade extension that compacted
// a plain JSON response. Never expose private _meta or replace independent
// text/images/audio/resources. Only serialize the model-visible structured data.
export function ensureCompatibleResult<T>(result: T): T {
  const r = result as any;
  if (!r || r.structuredContent == null || !Array.isArray(r.content)) return result;
  const json = JSON.stringify(r.structuredContent);
  if (r.content.some((item: any) => item?.type === "text" && item.text === json)) return result;
  const content = r.content.filter((item: any) => !(item?.type === "text" &&
    item.text === "Result in structuredContent." &&
    Object.keys(item).every(key => key === "type" || key === "text")));
  return { ...r, content: [...content, { type: "text", text: json }] } as T;
}
