/**
 * Partner support tickets, filed from the portal into MeridianLink's ticketing
 * system (Notion here; Jira or Salesforce cases in production).
 *
 * GET  /portal/tickets   the caller's tickets (staff: every partner's)
 * POST /portal/tickets   open a ticket for one of the caller's approved integrations
 *
 * The partner ID on every ticket comes from the registry, never from the
 * browser, so a partner can only file and see tickets for their own
 * integrations. Staff previewing a partner act as that partner.
 */
import { HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { createTicket, listTickets, notionConfigured } from "./notion";
import { getMembership, listMemberships } from "./registry";
import { isStaff } from "./portal-api";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store", vary: "authorization" },
  });

/** Integrations the caller may file and read tickets for. null = all (staff, not previewing). */
async function scope(request: ZuploRequest) {
  const me = await isStaff(request);
  const preview = request.headers.get("x-ml-preview-partner");
  if (me.isAdmin && preview) {
    const m = await getMembership(preview);
    return { me, all: false, partners: m && m.metadata.status === "approved" ? [m] : [] };
  }
  if (me.isAdmin) return { me, all: true, partners: [] };
  const approved = me.email
    ? (await listMemberships(me.email)).filter((m) => m.metadata.status === "approved")
    : [];
  return { me, all: false, partners: approved };
}

const notConnected = (request: ZuploRequest, context: ZuploContext) =>
  HttpProblems.serviceUnavailable(request, context, { detail: "Ticketing isn't connected: ML_NOTION_TOKEN is not set." });

export async function listMyTickets(request: ZuploRequest, context: ZuploContext) {
  if (!notionConfigured()) return notConnected(request, context);
  const { all, partners } = await scope(request);
  if (!all && !partners.length) {
    return HttpProblems.forbidden(request, context, {
      detail: "Support tickets are available once MeridianLink approves your access request.",
    });
  }
  try {
    const tickets = await listTickets(all ? null : partners.map((m) => m.id));
    return json({
      tickets,
      integrations: partners.map((m) => ({ id: m.id, partnerName: m.metadata.partnerName, lenderId: m.metadata.lenderId })),
      system: "Notion",
    });
  } catch (e) {
    context.log.error({ event: "ml.support.list_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: String((e as Error).message ?? e) });
  }
}

const SEVERITIES = ["Low", "Medium", "High"] as const;

export async function openTicket(request: ZuploRequest, context: ZuploContext) {
  if (!notionConfigured()) return notConnected(request, context);
  const { me, partners } = await scope(request);
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const subject = String(b.subject ?? "").trim();
  const description = String(b.description ?? "").trim();
  const severity = SEVERITIES.find((s) => s === b.severity) ?? "Medium";
  if (!subject || !description) {
    return HttpProblems.badRequest(request, context, { detail: "A subject and a description are required." });
  }
  // The integration must be one of the caller's own approved ones.
  const m = partners.find((p) => p.id === b.partnerId) ?? (partners.length === 1 ? partners[0] : undefined);
  if (!m) {
    return HttpProblems.forbidden(request, context, {
      detail: partners.length
        ? "Choose one of your approved integrations."
        : "Support tickets are available once MeridianLink approves your access request.",
    });
  }
  try {
    const ticket = await createTicket({
      subject: subject.slice(0, 200),
      description: description.slice(0, 1800),
      severity,
      partnerId: m.id,
      partner: `${m.metadata.partnerName}${m.metadata.lenderId ? ` (${m.metadata.lenderId})` : ""}`,
      requestedBy: me.email ?? "a portal user",
    });
    context.log.info({ event: "ml.support.ticket_opened", partnerId: m.id, ticket: ticket.number });
    return json({ ticket }, 201);
  } catch (e) {
    context.log.error({ event: "ml.support.create_failed", error: String(e) });
    return HttpProblems.badGateway(request, context, { detail: String((e as Error).message ?? e) });
  }
}
