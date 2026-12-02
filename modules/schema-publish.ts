/**
 * Staff "Schema publishing" backend.
 *
 * GET  /portal/schema          the live XSD, manifest and samples, so the
 *                              portal can check a proposed XSD against them.
 * POST /portal/schema/publish  opens a GitHub pull request with the new XSD.
 *                              The "Generate API artifacts from XSD" Action
 *                              then regenerates OpenAPI, routes, validation,
 *                              Postman and the change report on that PR, and
 *                              merging it deploys everything together.
 *
 * Detailed checks run in the portal (scripts/xsd-core.mjs) and again in the
 * Action; this route only sanity-checks the upload.
 * Needs ML_GITHUB_TOKEN (contents + pull requests write) and ML_GITHUB_REPO.
 */
import { environment, HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { audit } from "./audit";
import { SCHEMA_SOURCE } from "./generated/schema-source";
import { isStaff } from "./portal-api";

const GH = "https://api.github.com";

function githubConfig() {
  const token = environment.ML_GITHUB_TOKEN;
  const repo = environment.ML_GITHUB_REPO;
  return token && repo ? { token, repo } : undefined;
}

export async function getSchema(request: ZuploRequest, context: ZuploContext) {
  const me = await isStaff(request);
  if (!me.isAdmin) return HttpProblems.forbidden(request, context, { detail: "MeridianLink staff only." });
  return new Response(JSON.stringify({ ...SCHEMA_SOURCE, publishConfigured: !!githubConfig() }), {
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });
}

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

export async function publishSchema(request: ZuploRequest, context: ZuploContext) {
  const me = await isStaff(request);
  if (!me.isAdmin) return HttpProblems.forbidden(request, context, { detail: "MeridianLink staff only." });

  const gh = githubConfig();
  if (!gh) {
    return HttpProblems.notImplemented(request, context, {
      detail:
        "Publishing isn't set up yet. Add ML_GITHUB_TOKEN and ML_GITHUB_REPO to the gateway's environment variables, then try again.",
    });
  }

  const b: any = await request.json().catch(() => ({}));
  const xsd = String(b.xsd ?? "");
  const version = /<xs:schema[^>]*\sversion="([^"]+)"/.exec(xsd)?.[1];
  if (!/<xs:schema[\s>]/.test(xsd) || !version) {
    return HttpProblems.badRequest(request, context, { detail: 'That file isn\'t an XML Schema with a version="…" attribute.' });
  }

  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${GH}/repos/${gh.repo}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${gh.token}`,
        accept: "application/vnd.github+json",
        "user-agent": "meridianlink-partner-portal",
        "content-type": "application/json",
      },
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path}: ${res.status} ${body.message ?? ""}`);
    return body;
  };

  try {
    const main = await call("/git/ref/heads/main");
    const branch = `schema/v${version}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
    await call("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: main.object.sha }) });

    const manifestPath = "api-source/service-manifest.json";
    const xsdPath = SCHEMA_SOURCE.xsdPath;
    const live = await call(`/contents/${xsdPath}?ref=main`);
    const liveXsd = unb64(live.content);
    const liveVersion = /<xs:schema[^>]*\sversion="([^"]+)"/.exec(liveXsd)?.[1] ?? "previous";
    const historyFile = `history/consumer-api.v${liveVersion}.xsd`;

    // Keep the outgoing version so the change report compares against it.
    const existing = await fetch(`${GH}/repos/${gh.repo}/contents/api-source/${historyFile}?ref=${branch}`, {
      headers: { authorization: `Bearer ${gh.token}`, "user-agent": "meridianlink-partner-portal" },
    });
    const existingSha = existing.ok ? ((await existing.json()) as any).sha : undefined;
    await call(`/contents/api-source/${historyFile}`, {
      method: "PUT",
      body: JSON.stringify({ message: `Keep schema v${liveVersion} for comparison`, content: b64(liveXsd), branch, sha: existingSha }),
    });
    await call(`/contents/${xsdPath}`, {
      method: "PUT",
      body: JSON.stringify({ message: `Schema v${version}, published by ${me.email}`, content: b64(xsd), branch, sha: live.sha }),
    });
    const man = await call(`/contents/${manifestPath}?ref=${branch}`);
    const manifest = JSON.parse(unb64(man.content));
    manifest.previousXsd = historyFile;
    await call(`/contents/${manifestPath}`, {
      method: "PUT",
      body: JSON.stringify({ message: "Point the change report at the outgoing version", content: b64(JSON.stringify(manifest, null, 2) + "\n"), branch, sha: man.sha }),
    });

    const pr = await call("/pulls", {
      method: "POST",
      body: JSON.stringify({
        title: `Consumer API schema v${liveVersion} → v${version}`,
        head: branch,
        base: "main",
        body: [
          `Published from the partner portal by ${me.email}.`,
          "",
          "The **Generate API artifacts from XSD** check regenerates OpenAPI, gateway routes, validation rules, Postman collections and the change report on this PR. Merging it deploys the new schema to the gateway and docs together.",
          b.notes ? `\n**Notes:** ${String(b.notes).slice(0, 2000)}` : "",
        ].join("\n"),
      }),
    });

    audit(context, { action: "schema_publish_requested", actor: me.email, detail: `v${liveVersion} → v${version}`, pr: pr.html_url });
    return new Response(JSON.stringify({ pullRequest: pr.html_url, branch, version }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    context.log.error({ event: "ml.schema.publish_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: `Couldn't open the pull request: ${String((e as Error).message ?? e)}` });
  }
}
