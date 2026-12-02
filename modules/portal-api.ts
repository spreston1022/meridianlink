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
import { specFor } from "./spec-filter";
import { cleanDocs, defaultDocs, docCatalog, encodeDocs, externalFor, listFor, pdfFor, Reader, refreshKb, renderFor, storedDocs } from "./docs-access";
import { articleMarkdown } from "./notion";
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

/** Identity of the signed-in portal user, including whether they're MeridianLink staff. */
export const isStaff = identify;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Operations a partner can ever be granted (internal ones are excluded). */
const PARTNER_OPS = Object.entries(OPERATIONS)
  .filter(([, r]) => r.categories.length > 0)
  .map(([id]) => id);

const categoryOps = (category: string) =>
  Object.entries(OPERATIONS)
    .filter(([, r]) => (r.categories as readonly string[]).includes(category))
    .map(([id]) => id);

const list = (s?: string) => (s || "").split(",").filter(Boolean);

/** Keep only real, partner-facing operation IDs. */
const cleanOps = (ops: unknown): string[] =>
  Array.isArray(ops) ? [...new Set(ops.map(String))].filter((o) => PARTNER_OPS.includes(o)) : [];

/** What the gateway enforces for this partner (see modules/entitlements.ts). */
const approvedOps = (md: PartnerMetadata) =>
  list(md.operations).length ? list(md.operations) : categoryOps(md.category);

const profileOf = (md: PartnerMetadata) => ({
  category: md.category,
  loanTypes: list(md.loanTypes),
  competitor: md.competitor === "true",
});

function view(m: Membership, includeHistory = false) {
  const md = m.metadata;
  const category = CATEGORIES.find((c) => c.id === md.category);
  const entitledOps = approvedOps(md);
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
    // Articles enabled for this partner, and what the default rules suggest.
    docs: storedDocs(md.docs, profileOf(md)),
    suggestedDocs: defaultDocs(profileOf(md)),
    whitelistUrls: (md.whitelistUrls || "").split(",").filter(Boolean),
    uiAccess: md.uiAccess,
    uiGroup: md.uiAccess === "approved" && md.lenderId ? uiGroup(md.lenderId) : null,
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
  await refreshKb();
  const me = await identify(request);
  const memberships = me.email ? await listMemberships(me.email) : [];
  return json({
    identity: me,
    registry: registryMode(),
    categories: CATEGORIES.map((c) => ({ ...c, sandboxTemplate: SANDBOX_TEMPLATES[c.id] })),
    docCatalog: docCatalog(),
    // Partner-facing APIs from the service manifest (internal ones excluded).
    operationCatalog: Object.entries(OPERATIONS)
      .filter(([, r]) => r.categories.length > 0)
      .map(([id, r]) => ({ id, summary: r.summary, categories: r.categories })),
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
  if (!cleanOps(b.apis).length) return HttpProblems.badRequest(request, context, { detail: "Pick at least one API." });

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
    apis: cleanOps(b.apis).join(","),
    operations: "",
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
  await refreshKb();
  const { error } = await requireAdmin(request, context);
  if (error) return error;
  const all = await listMemberships();
  all.sort((a, b) => (b.metadata.requestedAt ?? "").localeCompare(a.metadata.requestedAt ?? ""));
  return json({ registry: registryMode(), requests: all.map((m) => view(m, true)) });
}

/** Identity-provider group that grants lender UI access to one sandbox lender (R9). */
export const uiGroup = (lenderId: string) => `lender-ui:${lenderId}`;

/** Sandbox lender template per integration type (R4): what approval creates. */
export const SANDBOX_TEMPLATES: Record<string, string> = {
  "auto-lead-gen": "Vehicle lending sandbox · 25 seeded VL applications",
  "real-estate-settlement": "HELOC/mortgage sandbox · 15 seeded HE/ML applications",
  "auto-insurance-protection": "Vehicle lending sandbox · 25 seeded VL applications w/ collateral",
};

/** "Template" lender provisioning per integration type (R4). Mocked for the POC. */
function provisionLenderFromTemplate(m: Membership) {
  // Company code plus a short code unique to this request, so similar
  // company names never share a lender (lender scope is checked by ID).
  const code = m.metadata.partnerName.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10) || "PARTNER";
  const unique = m.id.slice(-4).toUpperCase();
  const lenderId = `LND-${code}-${unique}-SBX`;
  return {
    lenderId,
    lenderName: m.metadata.lenderName || `${m.metadata.partnerName} Sandbox Lender`,
    template: SANDBOX_TEMPLATES[m.metadata.category] ?? "Generic consumer sandbox",
  };
}

export async function approveAccessRequest(request: ZuploRequest, context: ZuploContext) {
  await refreshKb();
  const { me, error } = await requireAdmin(request, context);
  if (error) return error;
  const m = await getMembership(request.params.id);
  if (!m) return HttpProblems.notFound(request, context);

  const b: any = await request.json().catch(() => ({}));
  const tier: Tier = ["sandbox", "pilot", "production"].includes(b.tier) ? b.tier : "sandbox";
  const lender = provisionLenderFromTemplate(m);
  const now = new Date().toISOString();
  const requested = list(m.metadata.apis);
  const operations = b.operations !== undefined ? cleanOps(b.operations) : requested.length ? requested : categoryOps(m.metadata.category);
  if (!operations.length) return HttpProblems.badRequest(request, context, { detail: "Approve at least one API." });
  const competitor = !!b.competitor;
  const docs =
    b.docs !== undefined
      ? cleanDocs(b.docs)
      : defaultDocs({ ...profileOf(m.metadata), competitor });
  const uiAccess = m.metadata.uiAccess === "requested" ? (b.approveUi === false ? "denied" : "approved") : m.metadata.uiAccess;

  let history = withHistory(m, {
    at: now,
    actor: me.email,
    action: "approved",
    detail: `tier=${tier}; APIs: ${operations.join(", ")}; docs: ${docs.join(", ") || "none"}; lender ${lender.lenderId} provisioned from template "${lender.template}"${uiAccess === "approved" ? "; UI access limited to own lender" : ""}`,
  });
  if (uiAccess === "approved") {
    // Lender UI access is granted in the identity provider the lender UI trusts:
    // the partner's user joins a group scoped to their lender. Simulated in the
    // POC; production calls the IdP's admin API (e.g. Auth0 Management API).
    history = withHistory({ ...m, metadata: { ...m.metadata, history } }, {
      at: now,
      actor: "identity provider",
      action: "ui_access_granted",
      detail: `${m.metadata.requestedBy} added to group ${uiGroup(lender.lenderId)} (simulated IdP call; single sign-on to MeridianLink's lender UI, ${lender.lenderId} only)`,
    });
  }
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
      operations: operations.join(","),
      docs: encodeDocs(docs),
      history,
    },
    `${m.metadata.partnerName}: ${CATEGORIES.find((c) => c.id === m.metadata.category)?.name} · ${lender.lenderId} (${tier})`,
  );
  if (!m.hasKey) await issueKey(m.id, `${tier} key for ${lender.lenderId}`);

  audit(context, { action: "access_approved", actor: me.email, partnerId: m.id, tier, lenderId: lender.lenderId });
  return json(view({ ...updated, hasKey: true }, true));
}

export async function updateTier(request: ZuploRequest, context: ZuploContext) {
  await refreshKb();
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
  if (b.operations !== undefined) {
    const next = cleanOps(b.operations);
    if (!next.length) return HttpProblems.badRequest(request, context, { detail: "Keep at least one API, or revoke access instead." });
    const current = approvedOps(m.metadata);
    const added = next.filter((o) => !current.includes(o));
    const removed = current.filter((o) => !next.includes(o));
    if (added.length || removed.length) {
      patch.operations = next.join(",");
      if (added.length) changes.push(`APIs granted: ${added.join(", ")}`);
      if (removed.length) changes.push(`APIs removed: ${removed.join(", ")}`);
    }
  }
  if (b.docs !== undefined) {
    const next = cleanDocs(b.docs);
    const current = storedDocs(m.metadata.docs, profileOf(m.metadata));
    const added = next.filter((d) => !current.includes(d));
    const removed = current.filter((d) => !next.includes(d));
    if (added.length || removed.length) {
      patch.docs = encodeDocs(next);
      if (added.length) changes.push(`docs granted: ${added.join(", ")}`);
      if (removed.length) changes.push(`docs removed: ${removed.join(", ")}`);
    }
  }
  if (b.status === "revoked") {
    patch.status = "revoked";
    changes.push("access revoked");
    if (m.metadata.uiAccess === "approved") {
      patch.uiAccess = "revoked";
      changes.push(`${m.metadata.requestedBy} removed from ${uiGroup(m.metadata.lenderId)} in the identity provider (simulated)`);
    }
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

// ---------------------------------------------------------------------------
// GET /portal/openapi.json: the API reference, trimmed to what this user may call
// ---------------------------------------------------------------------------
export async function getMySpec(request: ZuploRequest, context: ZuploContext) {
  const me = await identify(request);
  const serverUrl = new URL(request.url).origin;
  let operations: string[];
  let loanType: string | undefined;
  let description: string;

  // Staff see everything, including internal operations. When staff use
  // "preview as", the portal sends the persona's operations so they see
  // exactly that partner's reference.
  const preview = request.headers.get("x-ml-preview-operations");
  if (me.isAdmin && preview !== null) {
    operations = cleanOps(preview.split(","));
    loanType = request.headers.get("x-ml-preview-loan-type") ?? undefined;
    description = "Preview: the API reference exactly as this partner sees it.";
  } else if (me.isAdmin) {
    operations = Object.keys(OPERATIONS);
    description = "Full catalog, including internal-only operations. Visible to MeridianLink staff only.";
  } else {
    const approved = me.email
      ? (await listMemberships(me.email)).filter((m) => m.metadata.status === "approved")
      : [];
    operations = [...new Set(approved.flatMap((m) => approvedOps(m.metadata)))];
    loanType = list(approved[0]?.metadata.loanTypes)[0];
    description = operations.length
      ? "The operations MeridianLink has approved for your account. Need another one? Request it from the Partner Portal."
      : "No APIs are enabled for your account yet. Complete onboarding and MeridianLink will enable the APIs you're approved for.";
  }

  const spec = specFor(operations, { serverUrl, loanType, description });
  return new Response(JSON.stringify(spec), {
    headers: {
      "content-type": "application/json",
      // Per-user content: never cache in shared or browser caches.
      "cache-control": "private, no-store",
      vary: "authorization",
    },
  });
}

// ---------------------------------------------------------------------------
// Knowledge base: GET /portal/docs and GET /portal/docs/{slug}
// ---------------------------------------------------------------------------
async function readerFor(request: ZuploRequest): Promise<Reader> {
  await refreshKb();
  const me = await identify(request);
  const h = (k: string) => request.headers.get(k);
  // Staff "preview as": honoured only for MeridianLink staff.
  if (me.isAdmin && h("x-ml-preview-loan-types") !== null) {
    const loanTypes = (h("x-ml-preview-loan-types") ?? "").split(",").filter(Boolean);
    const competitor = h("x-ml-preview-competitor") === "true";
    const explicit = h("x-ml-preview-docs");
    const docs =
      explicit !== null
        ? cleanDocs(explicit.split(","))
        : defaultDocs({ category: h("x-ml-preview-category") ?? "", loanTypes, competitor });
    return { isAdmin: false, docs, loanTypes, competitor };
  }
  if (me.isAdmin) return { isAdmin: true, docs: [], loanTypes: [], competitor: false };
  const approved = me.email
    ? (await listMemberships(me.email)).filter((m) => m.metadata.status === "approved")
    : [];
  return {
    isAdmin: false,
    docs: [...new Set(approved.flatMap((m) => storedDocs(m.metadata.docs, profileOf(m.metadata))))],
    loanTypes: [...new Set(approved.flatMap((m) => list(m.metadata.loanTypes)))],
    competitor: approved.some((m) => m.metadata.competitor === "true"),
  };
}

const noStore = { "content-type": "application/json", "cache-control": "private, no-store", vary: "authorization" };

export async function listMyDocs(request: ZuploRequest, context: ZuploContext) {
  const reader = await readerFor(request);
  return new Response(JSON.stringify({ docs: listFor(reader) }), { headers: noStore });
}

export async function getMyDoc(request: ZuploRequest, context: ZuploContext) {
  const reader = await readerFor(request);
  const external = externalFor(request.params.slug, reader);
  if (external) {
    // Content stays in MeridianLink's existing knowledge base; the gateway checks
    // access, then reads it on the partner's behalf ("embedded"). sourceUrl is
    // the "redirect" option: open the original, behind that system's own sign-in.
    try {
      const markdown = await articleMarkdown(external.pageId);
      return new Response(
        JSON.stringify({
          slug: external.slug,
          kind: "external",
          source: "notion",
          title: external.title,
          audience: external.audience,
          topic: external.topic,
          sourceUrl: external.url,
          markdown,
        }),
        { headers: noStore },
      );
    } catch (e) {
      context.log.error({ event: "ml.notion.article_failed", error: String(e) });
      return HttpProblems.badGateway(request, context, { detail: "The knowledge base is unavailable right now." });
    }
  }
  const doc = renderFor(request.params.slug, reader);
  if (!doc) {
    return HttpProblems.forbidden(request, context, { detail: "This article isn't enabled for your account." });
  }
  return new Response(JSON.stringify(doc), { headers: noStore });
}

export async function getMyDocFile(request: ZuploRequest, context: ZuploContext) {
  const reader = await readerFor(request);
  const bytes = pdfFor(request.params.slug, reader);
  if (!bytes) {
    return HttpProblems.forbidden(request, context, { detail: "This document isn't enabled for your account." });
  }
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${request.params.slug}.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
