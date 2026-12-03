/**
 * Shared username/password screen in front of the whole portal (demo only).
 *
 * GET  /portal/site-gate   { enabled, valid }  (send x-ml-site-token to check a saved pass)
 * POST /portal/site-gate   { username, password } -> { token } or 401
 *
 * The credentials live only in gateway env vars ML_SITE_USERNAME and
 * ML_SITE_PASSWORD; if either is unset the gate is off. The token is an HMAC
 * of the credentials, so changing the password signs everyone out.
 *
 * This is a front door, not the security boundary: partner data, keys,
 * articles and tickets still need a real portal login, checked on every call.
 */
import { environment, HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";

const enc = new TextEncoder();

const creds = () => {
  const username = environment.ML_SITE_USERNAME;
  const password = environment.ML_SITE_PASSWORD;
  return username && password ? { username, password } : null;
};

async function hmac(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const tokenFor = (c: { username: string; password: string }) => hmac(`${c.username}\n${c.password}`, "ml-site-gate-v1");

/** Compare via HMAC under a random key so timing reveals nothing about the secret. */
async function same(a: string, b: string) {
  const key = crypto.randomUUID();
  return (await hmac(key, a)) === (await hmac(key, b));
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function siteGateStatus(request: ZuploRequest) {
  const c = creds();
  if (!c) return json({ enabled: false, valid: true });
  const token = request.headers.get("x-ml-site-token") ?? "";
  return json({ enabled: true, valid: !!token && (await same(token, await tokenFor(c))) });
}

export async function siteGateLogin(request: ZuploRequest, context: ZuploContext) {
  const c = creds();
  if (!c) return json({ enabled: false, token: "" });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const ok =
    (await same(String(b.username ?? "").trim().toLowerCase(), c.username.trim().toLowerCase())) &&
    (await same(String(b.password ?? ""), c.password));
  if (!ok) {
    context.log.warn({ event: "ml.site_gate.denied" });
    return HttpProblems.unauthorized(request, context, { detail: "That username and password don't match." });
  }
  return json({ enabled: true, token: await tokenFor(c) });
}
