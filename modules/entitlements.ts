/**
 * Entitlements policy (R8, access model).
 *
 * Deny by default. A call is allowed only if ALL of these hold:
 *   1. The partner's access request has been approved by MeridianLink.
 *   2. The operation is on the partner's approved list (`operations`, set
 *      per partner by MeridianLink on the Approvals page). Records approved
 *      before per-operation access fall back to their category's operations.
 *   3. The `{lenderId}` in the path is the lender the key was issued for.
 *
 * Anything else returns 403, is logged as `ml.entitlement.blocked`, alerts
 * the webhook, and is recorded on the partner's audit trail.
 */
import { HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { blockAndAlert, callNote } from "./audit";

export default async function entitlements(
  request: ZuploRequest,
  context: ZuploContext,
) {
  const op = context.route.raw<Record<string, any>>() ?? {};
  const allowedCategories: string[] = op["x-ml-categories"] ?? [];
  const partner = (request.user?.data ?? {}) as Record<string, string>;

  const deny = (reason: string, detail: string) => {
    blockAndAlert(request, context, reason, detail);
    return HttpProblems.forbidden(request, context, { detail, reason });
  };

  // Tag this request so the portal can find the partner's calls in the runtime logs.
  const sub = request.user?.sub ?? "";
  context.log.setLogProperties?.({ partnerId: sub });
  context.log.info(`ml.partner:${sub}`);

  if (partner.status !== "approved") {
    return deny("not_approved", "This API key's access request has not been approved by MeridianLink.");
  }

  const approvedOps = (partner.operations ?? "").split(",").filter(Boolean);
  const entitled =
    allowedCategories.length > 0 && // internal operations are never partner-callable
    (approvedOps.length ? approvedOps.includes(op.operationId) : allowedCategories.includes(partner.category));
  if (!entitled) {
    return deny(
      "endpoint_not_entitled",
      `Operation '${op.operationId}' is not enabled for this partner. Request it from the Partner Portal.`,
    );
  }

  const lenderId = request.params.lenderId;
  if (lenderId && lenderId !== partner.lenderId) {
    return deny(
      "lender_scope",
      `This key is scoped to lender '${partner.lenderId}' and cannot access lender '${lenderId}'.`,
    );
  }

  callNote(context, "ok", `Allowed: ${op.operationId} is enabled for your key on lender ${partner.lenderId} (${partner.tier || "sandbox"} tier)`);
  context.custom.partner = partner;
  return request;
}
