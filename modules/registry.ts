/**
 * Partner registry.
 *
 * Every partner access request is stored as a Zuplo API key *consumer*:
 *   - metadata  = the partner's entitlements (category, tier, lender, loan types, status...)
 *   - managers  = the partner users who can see/rotate the key in the portal
 *   - API key   = issued ONLY when MeridianLink approves the request
 *
 * Because the gateway's API key policy exposes consumer metadata as
 * `request.user.data`, the same record that drives the approval workflow is
 * what the gateway enforces at runtime. One source of truth, no sync jobs.
 *
 * If the Developer API isn't configured (local dev without `zuplo link`), an
 * in-memory store is used so the portal workflow can still be demoed.
 */
import { environment, ZuploContext } from "@zuplo/runtime";

export type RequestStatus = "pending" | "approved" | "rejected" | "revoked";
export type Tier = "sandbox" | "pilot" | "production";

/** Consumer metadata. Values are strings because the key service stores string maps. */
export interface PartnerMetadata {
  partnerName: string;
  category: string;
  loanTypes: string; // comma-separated, e.g. "VL" or "HE,ML"
  status: RequestStatus;
  tier: Tier | "";
  competitor: "true" | "false";
  lenderId: string;
  lenderName: string;
  environment: "sandbox" | "production";
  requestedBy: string;
  requestedAt: string;
  apis: string; // comma-separated operationIds the partner requested
  operations: string; // comma-separated operationIds MeridianLink approved (enforced)
  docs?: string; // knowledge-base articles enabled ("" = default rules, "none" = none)
  whitelistUrls: string;
  uiAccess: "none" | "requested" | "approved" | "denied" | "revoked";
  ndaAcceptedAt: string;
  trainingCompletedAt: string;
  businessCase: string;
  violationCount: string;
  history: string; // JSON array of audit events
}

export interface AuditEvent {
  at: string;
  actor: string;
  action: string;
  detail?: string;
}

export interface Membership {
  id: string;
  description?: string;
  metadata: PartnerMetadata;
  managers: string[];
  hasKey: boolean;
}

const DEV_API = "https://dev.zuplo.com/v1";

function config() {
  const apiKey = environment.ML_DEVELOPER_API_KEY;
  const bucket = environment.ML_API_KEY_BUCKET ?? environment.ZUPLO_API_KEY_SERVICE_BUCKET_NAME;
  const account = environment.ZUPLO_ACCOUNT_NAME;
  return apiKey && bucket && account ? { apiKey, bucket, account } : undefined;
}

export const registryMode = () => (config() ? "zuplo-api-key-service" : "in-memory");

// ---------------------------------------------------------------------------
// In-memory fallback
// ---------------------------------------------------------------------------
const memory = new Map<string, Membership>();

// ---------------------------------------------------------------------------
// Developer API helpers
// ---------------------------------------------------------------------------
async function dev(path: string, init: RequestInit = {}) {
  const c = config()!;
  const res = await fetch(
    `${DEV_API}/accounts/${c.account}/key-buckets/${c.bucket}${path}`,
    {
      ...init,
      headers: {
        authorization: `Bearer ${c.apiKey}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Zuplo Developer API ${init.method ?? "GET"} ${path} -> ${res.status}: ${await res.text()}`);
  }
  return res.status === 204 ? undefined : res.json();
}

function toMembership(c: any): Membership {
  return {
    id: c.name,
    description: c.description,
    metadata: c.metadata as PartnerMetadata,
    managers: (c.managers ?? []).map((m: any) => m.email ?? m),
    hasKey: (c.apiKeys ?? []).length > 0,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export async function listMemberships(managerEmail?: string): Promise<Membership[]> {
  if (!config()) {
    const all = [...memory.values()];
    return managerEmail
      ? all.filter((m) => m.managers.includes(managerEmail.toLowerCase()))
      : all;
  }
  const qs = new URLSearchParams({
    "include-api-keys": "true",
    "key-format": "none",
    "include-managers": "true",
    "tag.app": "ml-partner-portal",
    limit: "200",
  });
  if (managerEmail) qs.set("manager-email", managerEmail);
  const body = await dev(`/consumers?${qs}`);
  return (body.data ?? []).map(toMembership);
}

export async function getMembership(id: string): Promise<Membership | undefined> {
  if (!config()) return memory.get(id);
  try {
    const c = await dev(`/consumers/${id}?include-api-keys=true&key-format=none&include-managers=true`);
    return toMembership(c);
  } catch {
    return undefined;
  }
}

export async function createMembership(
  id: string,
  description: string,
  metadata: PartnerMetadata,
  manager: { email: string; sub: string },
): Promise<Membership> {
  if (!config()) {
    const m: Membership = { id, description, metadata, managers: [manager.email.toLowerCase()], hasKey: false };
    memory.set(id, m);
    return m;
  }
  // No API key yet. Keys are only issued when MeridianLink approves.
  const c = await dev(`/consumers?with-api-key=false`, {
    method: "POST",
    body: JSON.stringify({
      name: id,
      description,
      metadata,
      managers: [{ email: manager.email, sub: manager.sub }],
      tags: { app: "ml-partner-portal", category: metadata.category },
    }),
  });
  return toMembership({ ...c, managers: [{ email: manager.email }] });
}

export async function updateMembership(
  id: string,
  patch: Partial<PartnerMetadata>,
  description?: string,
): Promise<Membership> {
  const current = await getMembership(id);
  if (!current) throw new Error(`Unknown membership ${id}`);
  const metadata = { ...current.metadata, ...patch };
  if (!config()) {
    const m = { ...current, metadata, description: description ?? current.description };
    memory.set(id, m);
    return m;
  }
  await dev(`/consumers/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ metadata, ...(description ? { description } : {}) }),
  });
  return { ...current, metadata, description: description ?? current.description };
}

export async function issueKey(id: string, description: string) {
  if (!config()) {
    const m = memory.get(id);
    if (m) m.hasKey = true;
    return;
  }
  await dev(`/consumers/${id}/keys`, {
    method: "POST",
    body: JSON.stringify({ description }),
  });
}

export interface IssuedKey {
  id: string;
  key: string;
  description?: string;
  createdOn: string;
  expiresOn?: string;
}

export async function listKeys(id: string): Promise<IssuedKey[]> {
  if (!config()) {
    // In-memory mode can't mint real keys; show a placeholder so the flow is visible.
    return [{ id: "demo", key: "not-issued: set ML_DEVELOPER_API_KEY to issue real keys", createdOn: new Date().toISOString() }];
  }
  const body = await dev(`/consumers/${id}/keys?key-format=visible`);
  return (body.data ?? []).map((k: any) => ({
    id: k.id,
    key: k.key,
    description: k.description,
    createdOn: k.createdOn,
    expiresOn: k.expiresOn ?? undefined,
  }));
}

export function readHistory(m: Pick<Membership, "metadata">): AuditEvent[] {
  try {
    return JSON.parse(m.metadata.history || "[]");
  } catch {
    return [];
  }
}

export function withHistory(m: Pick<Membership, "metadata">, ev: AuditEvent): string {
  return JSON.stringify([...readHistory(m), ev].slice(-30));
}

/** Append an audit event to a partner record (used for blocked calls, in the background). */
export async function appendHistory(
  context: ZuploContext,
  id: string,
  ev: AuditEvent,
  extra: Partial<PartnerMetadata> = {},
) {
  try {
    const m = await getMembership(id);
    if (!m) return;
    await updateMembership(id, { ...extra, history: withHistory(m, ev) });
  } catch (err) {
    context.log.error("Failed to append audit history", { id, err: String(err) });
  }
}
