/**
 * GET /portal/logs: the signed-in partner's recent API calls (R5 log viewer).
 *
 * Every partner API route has Zuplo's Audit Logs policy right after API key
 * auth, so each call (including blocked ones) is recorded against the
 * partner's API key consumer. Our own policies add detail events on the same
 * request: why it was blocked, missing XSD elements, deprecation and version
 * warnings. This route reads both from the Audit Logs API and merges them.
 *
 * Only partners with an approved access request can see logs, and only their
 * own. MeridianLink staff can pass ?partnerId= to view any partner's calls.
 */
import { environment, HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { getMembership, listMemberships } from "./registry";
import { isStaff } from "./portal-api";

interface AuditEvent {
  id: string;
  type: string;
  time: string;
  actorsub?: string;
  requestid?: string;
  httpmethod?: string;
  httpurl?: string;
  httpstatus?: number;
  success?: boolean;
  data?: Record<string, unknown>;
}

async function eventsFor(actorSub: string, since: Date): Promise<AuditEvent[]> {
  const apiKey = environment.ML_DEVELOPER_API_KEY;
  const bucket = environment.ML_API_KEY_BUCKET;
  if (!apiKey || !bucket) throw new Error("Call logs aren't set up: ML_DEVELOPER_API_KEY and ML_API_KEY_BUCKET are required.");
  const url = new URL(`https://dev.zuplo.com/v1/audit-logs/${bucket}/events`);
  url.searchParams.set("actorSub", actorSub);
  url.searchParams.set("startDate", since.toISOString());
  url.searchParams.set("endDate", new Date().toISOString());
  url.searchParams.set("limit", "100");
  const res = await fetch(url, { headers: { authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`Audit Logs API returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { data?: AuditEvent[] };
  return body.data ?? [];
}

export async function getMyLogs(request: ZuploRequest, context: ZuploContext) {
  const me = await isStaff(request);
  const asked = new URL(request.url).searchParams.get("partnerId");

  let partners: { id: string; name: string; lenderId: string }[];
  if (me.isAdmin && asked) {
    const m = await getMembership(asked);
    if (!m) return HttpProblems.notFound(request, context);
    partners = [{ id: m.id, name: m.metadata.partnerName, lenderId: m.metadata.lenderId }];
  } else {
    const approved = me.email
      ? (await listMemberships(me.email)).filter((m) => m.metadata.status === "approved")
      : [];
    if (!approved.length) {
      return HttpProblems.forbidden(request, context, {
        detail: "API call logs are available once MeridianLink approves your access request.",
      });
    }
    partners = approved.map((m) => ({ id: m.id, name: m.metadata.partnerName, lenderId: m.metadata.lenderId }));
  }

  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  try {
    const all = (await Promise.all(partners.map(async (p) => (await eventsFor(p.id, since)).map((e) => ({ e, p }))))).flat();
    // One row per request: the gateway's request event, plus our detail events.
    const byRequest = new Map<string, any>();
    for (const { e, p } of all) {
      const key = e.requestid ?? e.id;
      const row = byRequest.get(key) ?? { requestId: key, partner: p.name, lenderId: p.lenderId, notes: [] as any[] };
      if (e.type.endsWith(".api.request")) {
        Object.assign(row, { time: e.time, method: e.httpmethod, path: e.httpurl, status: e.httpstatus, success: e.success });
      } else {
        row.time ??= e.time;
        row.notes.push({ kind: e.type.split(".").pop(), detail: String(e.data?.detail ?? ""), operationId: e.data?.operationId });
      }
      byRequest.set(key, row);
    }
    const calls = [...byRequest.values()].sort((a, b) => String(b.time).localeCompare(String(a.time))).slice(0, 100);
    return new Response(JSON.stringify({ calls, since: since.toISOString() }), {
      headers: { "content-type": "application/json", "cache-control": "private, no-store" },
    });
  } catch (e) {
    context.log.error({ event: "ml.logs.query_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: String((e as Error).message ?? e) });
  }
}
