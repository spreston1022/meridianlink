/**
 * Content restriction beyond the API (R7), enforced on the response.
 *
 * Two partners can be entitled to the same endpoint (e.g. "Get application
 * status") but only see data for their own loan types. If the backend returns
 * an application whose <LoanType> isn't in the partner's approved loan types,
 * the response is replaced with a 403 and the attempt is logged + alerted.
 */
import { HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { blockAndAlert } from "./audit";

export default async function loanTypeGuard(
  response: Response,
  request: ZuploRequest,
  context: ZuploContext,
) {
  if (!response.ok) return response;
  const partner = (request.user?.data ?? {}) as Record<string, string>;
  const allowed = (partner.loanTypes ?? "").split(",").map((s) => s.trim()).filter(Boolean);

  const body = await response.clone().text();
  const match = body.match(/<(?:\w+:)?LoanType>\s*([A-Z]+)\s*</);
  if (!match) return response;

  const loanType = match[1];
  if (allowed.includes(loanType)) return response;

  blockAndAlert(request, context, "loan_type", `Loan type ${loanType} is not in [${allowed.join(", ")}]`);
  return HttpProblems.forbidden(request, context, {
    detail: `Your integration is approved for loan types [${allowed.join(", ")}]. This record is a '${loanType}' loan.`,
    reason: "loan_type",
  });
}
