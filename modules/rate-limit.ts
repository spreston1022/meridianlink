/**
 * Per-partner, per-tier, per-environment rate limits (R11, R12).
 *
 * The tier comes from the partner's approved access record, so moving a
 * partner from sandbox -> pilot -> production is a metadata change made in
 * the approvals console. No redeploy required.
 */
import {
  CustomRateLimitDetails,
  environment,
  ZuploContext,
  ZuploRequest,
} from "@zuplo/runtime";

export const TIER_LIMITS: Record<string, number> = {
  sandbox: 30, // per minute. Keeps sandbox cost in check.
  pilot: 120,
  production: 600,
};

export function tierRateLimit(
  request: ZuploRequest,
  context: ZuploContext,
  policyName: string,
): CustomRateLimitDetails | undefined {
  const data = (request.user?.data ?? {}) as Record<string, string>;
  const tier = data.tier || "sandbox";
  const env = environment.ZUPLO_ENVIRONMENT_TYPE ?? "local";
  return {
    key: `${request.user?.sub ?? "anon"}:${env}`,
    requestsAllowed: TIER_LIMITS[tier] ?? TIER_LIMITS.sandbox,
    timeWindowMinutes: 1,
  };
}
