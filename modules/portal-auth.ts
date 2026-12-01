/**
 * Portal login check for /portal/* routes.
 *
 * Validates the portal user's access token by calling the IdP's OIDC
 * /userinfo endpoint. Works for opaque and JWT access tokens, and gives us a
 * trusted email + email_verified (used for partner lookup and admin checks).
 * Results are cached briefly per token.
 */
import { HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";

interface Options {
  issuer: string;
}

interface Info {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  expires: number;
}

const cache = new Map<string, Info>();
const TTL_MS = 5 * 60 * 1000;

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default async function portalAuth(
  request: ZuploRequest,
  context: ZuploContext,
  options: Options,
) {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    return HttpProblems.unauthorized(request, context, { detail: "Sign in to the portal first." });
  }

  const key = await sha256(token);
  let info = cache.get(key);
  if (!info || info.expires < Date.now()) {
    const res = await fetch(new URL("userinfo", options.issuer), {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      cache.delete(key);
      return HttpProblems.unauthorized(request, context, { detail: "Portal session is invalid or expired." });
    }
    const u: any = await res.json();
    info = {
      sub: String(u.sub),
      email: String(u.email ?? "").toLowerCase(),
      email_verified: Boolean(u.email_verified),
      name: u.name,
      expires: Date.now() + TTL_MS,
    };
    cache.set(key, info);
  }

  request.user = {
    sub: info.sub,
    data: { email: info.email, email_verified: info.email_verified, name: info.name },
  };
  return request;
}
