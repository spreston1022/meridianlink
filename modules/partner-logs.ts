/**
 * Partner-facing gateway logs (R5 log viewer, R3 try-it).
 *
 * GET /portal/logs              the partner's recent calls (last 24h)
 * GET /portal/logs/{requestId}  one call's gateway log lines
 *
 * Reads Zuplo's runtime request logs (the same logs as Observability > Logs)
 * through the Developer API. Every partner call is tagged with
 * "ml.partner:<consumer>" (modules/entitlements.ts) so it can be found, and
 * each request's detail carries userSub, so ownership is checked before
 * anything is returned. Partners only see lines with a partner prefix
 * ([ok], [blocked], [invalid], [warning]); internal lines stay internal.
 *
 * Approved partners only, and only their own calls. Staff can pass
 * ?partnerId= (list) or view any request.
 */
import { environment, HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { PARTNER_PREFIXES } from "./audit";
import { getMembership, listMemberships } from "./registry";
import { isStaff } from "./portal-api";

const DEV = "https://dev.zuplo.com/v1";

function logsBase() {
  const apiKey = environment.ML_DEVELOPER_API_KEY;
  const deployment = environment.ZUPLO_ENVIRONMENT_NAME;
  if (!apiKey || !deployment) throw new Error("Gateway logs aren't set up: ML_DEVELOPER_API_KEY is required.");
  return { apiKey, url: `${DEV}/deployments/${deployment}/logs/requests` };
}

async function devGet(url: string, apiKey: string) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${apiKey}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Runtime logs API returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as any;
}

/** The partners (API key consumers) the caller may see logs for. */
async function allowedPartners(request: ZuploRequest, context: ZuploContext) {
  const me = await isStaff(request);
  const asked = new URL(request.url).searchParams.get("partnerId");
  if (me.isAdmin && asked) {
    const m = await getMembership(asked);
    return { me, partners: m ? [{ id: m.id, name: m.metadata.partnerName, lenderId: m.metadata.lenderId }] : [] };
  }
  const approved = me.email
    ? (await listMemberships(me.email)).filter((m) => m.metadata.status === "approved")
    : [];
  // A partner with several integrations can narrow to one of their own.
  const mine = asked ? approved.filter((m) => m.id === asked) : approved;
  return { me, partners: mine.map((m) => ({ id: m.id, name: m.metadata.partnerName, lenderId: m.metadata.lenderId })) };
}

const notApproved = (request: ZuploRequest, context: ZuploContext) =>
  HttpProblems.forbidden(request, context, {
    detail: "API call logs are available once MeridianLink approves your access request.",
  });

const partnerLines = (logs: any[]) =>
  (logs ?? [])
    .sort((a, b) => (a.atomicCounter ?? 0) - (b.atomicCounter ?? 0))
    .map((l) => ({ time: l.timestamp, severity: l.severity, message: (l.messages ?? []).join(" ") }))
    .filter((l) => PARTNER_PREFIXES.some((p) => l.message.startsWith(p)));

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });

export async function getMyLogs(request: ZuploRequest, context: ZuploContext) {
  const { me, partners } = await allowedPartners(request, context);
  if (!partners.length) return me.isAdmin ? HttpProblems.notFound(request, context) : notApproved(request, context);

  try {
    const { apiKey, url } = logsBase();
    const end = new Date();
    const start = new Date(end.getTime() - 24 * 3600 * 1000);
    const lists = await Promise.all(
      partners.map(async (p) => {
        const u = new URL(url);
        u.searchParams.set("startTime", start.toISOString());
        u.searchParams.set("endTime", end.toISOString());
        u.searchParams.set("search", `ml.partner:${p.id}`);
        u.searchParams.set("limit", "50");
        const body = await devGet(u.toString(), apiKey);
        return (body?.data ?? []).map((r: any) => ({ ...r, partner: p.name, lenderId: p.lenderId }));
      }),
    );
    const recent = lists
      .flat()
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
      .slice(0, 25);
    // Pull each call's partner-visible log lines.
    const calls = await Promise.all(
      recent.map(async (r: any) => {
        const detail = await devGet(`${url}/${r.requestId}`, apiKey).catch(() => null);
        return {
          requestId: r.requestId,
          time: r.timestamp,
          method: r.httpMethod,
          path: detail?.request?.routePath ?? r.routePath,
          status: r.httpStatus,
          durationMs: r.durationMs,
          partner: r.partner,
          lenderId: r.lenderId,
          lines: partnerLines(detail?.logs),
        };
      }),
    );
    return json({ calls, since: start.toISOString() });
  } catch (e) {
    context.log.error({ event: "ml.logs.query_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: String((e as Error).message ?? e) });
  }
}

export async function getRequestLog(request: ZuploRequest, context: ZuploContext) {
  const { me, partners } = await allowedPartners(request, context);
  if (!me.isAdmin && !partners.length) return notApproved(request, context);
  try {
    const { apiKey, url } = logsBase();
    const detail = await devGet(`${url}/${encodeURIComponent(request.params.requestId)}`, apiKey);
    // Logs can take a few seconds to arrive; the console retries on 404.
    if (!detail) return HttpProblems.notFound(request, context, { detail: "No logs for that request yet." });
    const owner = detail.request?.userSub;
    if (!me.isAdmin && !partners.some((p) => p.id === owner)) {
      return HttpProblems.forbidden(request, context, { detail: "That request wasn't made with your API key." });
    }
    return json({
      requestId: detail.request?.requestId,
      time: detail.request?.timestamp,
      status: detail.request?.httpStatus,
      durationMs: detail.request?.durationMs,
      lines: partnerLines(detail.logs),
    });
  } catch (e) {
    context.log.error({ event: "ml.logs.query_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: String((e as Error).message ?? e) });
  }
}
