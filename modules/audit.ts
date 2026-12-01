/**
 * Audit + alerting (R8, R10).
 *
 * Every security-relevant event is written as a structured log line
 * (`event: "ml.audit"`) so it can be shipped to any log sink (Datadog, Splunk,
 * etc. via a logging plugin in zuplo.runtime.ts). Blocked calls are also posted
 * to ALERT_WEBHOOK_URL (Slack / Teams / PagerDuty) and recorded on the
 * partner's record so they show up in the MeridianLink approvals console.
 */
import { environment, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { appendHistory } from "./registry";

export interface AuditPayload {
  action: string;
  actor: string;
  partnerId?: string;
  detail?: string;
  [k: string]: unknown;
}

export function audit(context: ZuploContext, payload: AuditPayload) {
  context.log.info({ event: "ml.audit", at: new Date().toISOString(), ...payload });
}

export function blockAndAlert(
  request: ZuploRequest,
  context: ZuploContext,
  reason: string,
  detail: string,
) {
  const partnerId = request.user?.sub;
  const data = (request.user?.data ?? {}) as Record<string, string>;
  const payload = {
    event: "ml.entitlement.blocked",
    at: new Date().toISOString(),
    reason,
    detail,
    partnerId,
    partnerName: data.partnerName,
    category: data.category,
    tier: data.tier,
    method: request.method,
    path: new URL(request.url).pathname,
    operationId: context.route.raw()?.operationId,
    requestId: context.requestId,
  };
  context.log.warn(payload);

  const webhook = environment.ALERT_WEBHOOK_URL;
  if (webhook) {
    context.waitUntil(
      fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: `🚫 Out-of-scope call blocked: ${payload.partnerName ?? partnerId} (${payload.category}) → ${payload.method} ${payload.path} [${reason}]`,
          ...payload,
        }),
      }).catch(() => undefined),
    );
  }

  if (partnerId) {
    context.waitUntil(
      appendHistory(
        context,
        partnerId,
        {
          at: payload.at,
          actor: "gateway",
          action: "blocked",
          detail: `${payload.method} ${payload.path}: ${reason}`,
        },
        { violationCount: String(Number(data.violationCount ?? "0") + 1) },
      ),
    );
  }
}
