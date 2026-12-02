/**
 * Sandbox backend for the POC.
 *
 * Returns the sample response payloads from /api-source/samples, personalised for
 * the caller's lender and application. In a real rollout this handler is
 * replaced by a URL Forward handler to the MeridianLink sandbox/test
 * environment; every policy in front of it stays the same.
 */
import { ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { OPERATIONS, SCHEMA_VERSION } from "./generated/catalog";

export default async function (request: ZuploRequest, context: ZuploContext) {
  const opId = context.route.raw()?.operationId;
  const rule = OPERATIONS[opId];
  const lenderId = request.params.lenderId ?? "";
  const applicationId = request.params.applicationId ?? "APP-VL-20261201-0042";
  const loanType = applicationId.match(/-(VL|HE|ML|DA)-/)?.[1] ?? "VL";

  const body = (rule?.responseSample ?? "<Empty/>")
    .replaceAll("{lenderId}", lenderId)
    .replaceAll("{applicationId}", applicationId)
    .replace(/<LoanType>[A-Z]+<\/LoanType>/, `<LoanType>${loanType}</LoanType>`);

  const headers = new Headers({
    "content-type": "application/xml",
    "x-ml-environment": "sandbox",
    "x-ml-lender": lenderId,
    "x-ml-schema-version": SCHEMA_VERSION,
    ...(context.custom.schemaWarnings ?? {}),
  });

  context.log.info(`[ok] Sandbox lender ${request.params.lenderId ?? ""} responded ${rule?.responseStatus ?? 200}`);
  return new Response(body, { status: rule?.responseStatus ?? 200, headers });
}
