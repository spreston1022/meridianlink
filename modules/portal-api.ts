/**
 * Partner Portal backend: onboarding, access requests and approvals
 * (R1, R4, R8, R9, R10, R12).
 *
 * Partners call these routes from the developer portal with their portal
 * login (JWT). MeridianLink admins approve/reject. Approval is the ONLY path
 * that issues an API key, so MeridianLink keeps control of production access.
 */
import {
  environment,
  HttpProblems,
  ZuploContext,
  ZuploRequest,
} from "@zuplo/runtime";
import { CATEGORIES, OPERATIONS } from "./generated/catalog";
import { audit } from "./audit";
import {
  createMembership,
  getMembership,
  issueKey,
  listKeys,
  listMemberships,
  Membership,
  PartnerMetadata,
  readHistory,
  registryMode,
  Tier,
  updateMembership,
  withHistory,
} from "./registry";

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

interface Identity {
  sub: string;
  email: string;
  name?: string;
  isAdmin: boolean;
}

async function identify(request: ZuploRequest): Promise<Identity> {
  // Set by the portal-user-auth policy from the IdP's /userinfo (trusted).
  const u = request.user!;
  const email = String(u.data.email ?? "").toLowerCase();
  const verified = Boolean(u.data.email_verified);
  const adminEmails = (environment.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const adminDomains = (environment.ADMIN_EMAIL_DOMAINS ?? "meridianlink.com,zuplo.com").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const domain = email.split("@")[1] ?? "";
  const isAdmin = adminEmails.includes(email) || (verified && adminDomains.includes(domain));
  return { sub: u.sub, email, name: u.data.name as string | undefined, isAdmin };
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

function view(m: Membership, includeHistory = false) {
  const md = m.metadata;
  const category = CATEGORIES.find((c) => c.id === md.category);
  const entitledOps = Object.entries(OPERATIONS)
    .filter(([, r]) => r.categories.includes(md.category))
    .map(([id]) => id);
  return {
    id: m.id,
    partnerName: md.partnerName,
    category: md.category,
    categoryName: category?.name ?? md.category,
    loanTypes: (md.loanTypes || "").split(",").filter(Boolean),
    status: md.status,
    tier: md.tier || null,
    competitor: md.competitor === "true",
    lenderId: md.lenderId || null,
    lenderName: md.lenderName || null,
    environment: md.environment,
    requestedBy: md.requestedBy,
    requestedAt: md.requestedAt,
    apis: (md.apis || "").split(",").filter(Boolean),
    entitledOperations: md.status === "approved" ? entitledOps : [],
    whitelistUrls: (md.whitelistUrls || "").split(",").filter(Boolean),
    uiAccess: md.uiAccess,
    ndaAcceptedAt: md.ndaAcceptedAt || null,
    trainingCompletedAt: md.trainingCompletedAt || null,
    businessCase: md.businessCase,
    violationCount: Number(md.violationCount || 0),
    hasKey: m.hasKey,
    managers: m.managers,
    ...(includeHistory ? { history: readHistory(m) } : {}),
  };
}

// ---------------------------------------------------------------------------
// GET /portal/me
// ---------------------------------------------------------------------------
export async function getMe(request: ZuploRequest, context: ZuploContext) {
  const me = await identify(request);
  const memberships = me.email ? await listMemberships(me.email) : [];
  return json({
    identity: me,
    registry: registryMode(),
    categories: CATEGORIES,
    memberships: memberships.map((m) => view(m, true)),
  });
}

// ---------------------------------------------------------------------------
// POST /portal/access-requests  (partner)
// ---------------------------------------------------------------------------
export async function createAccessRequest(request: ZuploRequest, context: ZuploContext) {
  const me = await identify(request);
  if (!me.email) {
    return HttpProblems.unauthorized(request, context, { detail: "Your login has no email address." });
  }
  const b: any = await request.json();
  const category = CATEGORIES.find((c) => c.id === b.category);
  if (!category) return HttpProblems.badRequest(request, context, { detail: "Unknown integration category." });
  if (!b.ndaAccepted) return HttpProblems.badRequest(request, context, { detail: "The NDA must be accepted before requesting access." });
  if (!b.trainingCompleted) return HttpProblems.badRequest(request, context, { detail: "Complete the technical training before requesting access." });
  if (!b.partnerName || !b.businessCase) return HttpProblems.badRequest(request, context, { detail: "Partner name and business case are required." });

  const slug = String(b.partnerName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const id = `${slug}-${category.id}-${crypto.randomUUID().slice(0, 6)}`;
  const now = new Date().toISOString();
  const metadata: PartnerMetadata = {
    partnerName: String(b.partnerName),
    category: category.id,
    loanTypes: category.loanTypes.join(","),
    status: "pending",
    tier: "",
    competitor: "false",
    lenderId: "",
    lenderName: String(b.lenderName ?? ""),
    environment: "sandbox",
    requestedBy: me.email,
    requestedAt: now,
    apis: (b.apis ?? []).join(","),
    whitelistUrls: (b.whitelistUrls ?? []).join(","),
    uiAccess: b.uiAccess ? "requested" : "none",
    ndaAcceptedAt: now,
    trainingCompletedAt: now,
    businessCase: String(b.businessCase).slice(0, 1000),
    violationCount: "0",
    history: JSON.stringify([
      { at: now, actor: me.email, action: "nda_accepted" },
      { at: now, actor: me.email, action: "training_completed" },
      { at: now, actor: me.email, action: "requested", detail: `${category.name} sandbox lender${b.uiAccess ? " + UI access" : ""}` },
    ]),
  };
  const m = await createMembership(id, `${metadata.partnerName}: ${category.name} (pending approval)`, metadata, me);
  audit(context, { action: "access_requested", actor: me.email, partnerId: id, category: category.id });
  return json(view(m, true), 201);
}

// ---------------------------------------------------------------------------
// Admin routes
// ---------------------------------------------------------------------------
async function requireAdmin(request: ZuploRequest, context: ZuploContext) {
  const me = await identify(request);
  if (!me.isAdmin) {
    audit(context, { action: "admin_denied", actor: me.email || me.sub });
    return { me, error: HttpProblems.forbidden(request, context, { detail: "MeridianLink staff only." }) };
  }
  return { me };
}

export async function listAccessRequests(request: ZuploRequest, context: ZuploContext) {
  const { error } = await requireAdmin(request, context);
  if (error) return error;
  const all = await listMemberships();
  all.sort((a, b) => (b.metadata.requestedAt ?? "").localeCompare(a.metadata.requestedAt ?? ""));
  return json({ registry: registryMode(), requests: all.map((m) => view(m, true)) });
}

/** "Template" lender provisioning per integration type (R4). Mocked for the POC. */
function provisionLenderFromTemplate(m: Membership) {
  const code = m.metadata.partnerName.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10);
  const lenderId = `LND-${code}-SBX`;
  const templates: Record<string, string> = {
    "auto-lead-gen": "Vehicle lending sandbox · 25 seeded VL applications",
    "real-estate-settlement": "HELOC/mortgage sandbox · 15 seeded HE/ML applications",
    "auto-insurance-protection": "Vehicle lending sandbox · 25 seeded VL applications w/ collateral",
  };
  return {
    lenderId,
    lenderName: m.metadata.lenderName || `${m.metadata.partnerName} Sandbox Lender`,
    template: templates[m.metadata.category] ?? "Generic consumer sandbox",
  };
}

export async function approveAccessRequest(request: ZuploRequest, context: ZuploContext) {
  const { me, error } = await requireAdmin(request, context);
  if (error) return error;
  const m = await getMembership(request.params.id);
  if (!m) return HttpProblems.notFound(request, context);

  const b: any = await request.json().catch(() => ({}));
  const tier: Tier = ["sandbox", "pilot", "production"].includes(b.tier) ? b.tier : "sandbox";
  const lender = provisionLenderFromTemplate(m);
  const now = new Date().toISOString();
  const uiAccess = m.metadata.uiAccess === "requested" ? (b.approveUi === false ? "denied" : "approved") : m.metadata.uiAccess;

  let history = withHistory(m, {
    at: now,
    actor: me.email,
    action: "approved",
    detail: `tier=${tier}; lender ${lender.lenderId} provisioned from template "${lender.template}"${uiAccess === "approved" ? "; UI access limited to own lender" : ""}`,
  });
  const updated = await updateMembership(
    m.id,
    {
      status: "approved",
      tier,
      competitor: b.competitor ? "true" : "false",
      lenderId: lender.lenderId,
      lenderName: lender.lenderName,
      environment: tier === "production" ? "production" : "sandbox",
      uiAccess,
      history,
    },
    `${m.metadata.partnerName}: ${CATEGORIES.find((c) => c.id === m.metadata.category)?.name} · ${lender.lenderId} (${tier})`,
  );
  if (!m.hasKey) await issueKey(m.id, `${tier} key for ${lender.lenderId}`);

  audit(context, { action: "access_approved", actor: me.email, partnerId: m.id, tier, lenderId: lender.lenderId });
  return json(view({ ...updated, hasKey: true }, true));
}

export async function updateTier(request: ZuploRequest, context: ZuploContext) {
  const { me, error } = await requireAdmin(request, context);
  if (error) return error;
  const m = await getMembership(request.params.id);
  if (!m) return HttpProblems.notFound(request, context);
  const b: any = await request.json().catch(() => ({}));
  const patch: Partial<PartnerMetadata> = {};
  const changes: string[] = [];
  if (b.tier && b.tier !== m.metadata.tier) {
    patch.tier = b.tier;
    changes.push(`tier ${m.metadata.tier || "-"} → ${b.tier}`);
  }
  if (typeof b.competitor === "boolean" && String(b.competitor) !== m.metadata.competitor) {
    patch.competitor = b.competitor ? "true" : "false";
    changes.push(`competitor=${b.competitor}`);
  }
  if (b.status === "revoked") {
    patch.status = "revoked";
    changes.push("access revoked");
  }
  if (!changes.length) return json(view(m, true));
  patch.history = withHistory(m, { at: new Date().toISOString(), actor: me.email, action: "entitlement_changed", detail: changes.join("; ") });
  const updated = await updateMembership(m.id, patch);
  audit(context, { action: "entitlement_changed", actor: me.email, partnerId: m.id, detail: changes.join("; ") });
  return json(view(updated, true));
}

export async function rejectAccessRequest(request: ZuploRequest, context: ZuploContext) {
  const { me, error } = await requireAdmin(request, context);
  if (error) return error;
  const m = await getMembership(request.params.id);
  if (!m) return HttpProblems.notFound(request, context);
  const b: any = await request.json().catch(() => ({}));
  const updated = await updateMembership(m.id, {
    status: "rejected",
    history: withHistory(m, { at: new Date().toISOString(), actor: me.email, action: "rejected", detail: b.reason }),
  });
  audit(context, { action: "access_rejected", actor: me.email, partnerId: m.id, detail: b.reason });
  return json(view(updated, true));
}

// ---------------------------------------------------------------------------
// GET /portal/keys: the signed-in partner's issued keys (powers the API Keys page)
// ---------------------------------------------------------------------------
export async function getMyKeys(request: ZuploRequest, context: ZuploContext) {
  const me = await identify(request);
  if (!me.email) return json({ data: [] });
  const memberships = (await listMemberships(me.email)).filter(
    (m) => m.metadata.status === "approved" && m.hasKey,
  );
  const data = await Promise.all(
    memberships.map(async (m) => ({
      id: m.id,
      label: `${m.metadata.partnerName} · ${m.metadata.lenderId} (${m.metadata.tier})`,
      apiKeys: await listKeys(m.id),
    })),
  );
  return json({ data });
}
