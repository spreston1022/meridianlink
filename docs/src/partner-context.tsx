/**
 * Partner context for the portal (RBAC, R7).
 *
 * Who a user is comes from the IdP (Auth0 here). What they're entitled to
 * comes from MeridianLink's partner registry on the gateway (`GET /portal/me`):
 * category, loan types, tier, competitor status, lender, and whether they're
 * MeridianLink staff.
 *
 * In production the same claims can be stamped into the ID token by an IdP
 * rule/action (e.g. an Auth0 Action that calls /portal/me), and every check
 * below would read `auth.profile` directly. The checks don't change.
 *
 * MeridianLink staff can "preview as" a partner persona to see exactly what
 * that partner sees, which is useful for support and for this demo.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAuth, useZudoku } from "zudoku/hooks";
import { useLocation, useNavigate } from "zudoku/router";

const env = (k: string): string | undefined =>
  (import.meta as any).env?.[k] ?? (typeof process !== "undefined" ? process.env?.[k] : undefined);

export const GATEWAY_URL: string =
  env("ZUPLO_PUBLIC_GATEWAY_URL") ?? env("ZUPLO_SERVER_URL") ?? "http://localhost:9000";

export interface Membership {
  id: string;
  partnerName: string;
  category: string;
  categoryName: string;
  loanTypes: string[];
  status: "pending" | "approved" | "rejected" | "revoked";
  tier: "sandbox" | "pilot" | "production" | null;
  competitor: boolean;
  lenderId: string | null;
  lenderName: string | null;
  environment: string;
  requestedBy: string;
  requestedAt: string;
  apis: string[];
  entitledOperations: string[];
  docs: string[];
  suggestedDocs: string[];
  whitelistUrls: string[];
  uiAccess: "none" | "requested" | "approved" | "denied" | "revoked";
  uiGroup?: string | null;
  ndaAcceptedAt: string | null;
  trainingCompletedAt: string | null;
  businessCase: string;
  violationCount: number;
  hasKey: boolean;
  managers: string[];
  history?: { at: string; actor: string; action: string; detail?: string }[];
}

export interface Category {
  id: string;
  name: string;
  description: string;
  loanTypes: readonly string[];
  sandboxTemplate?: string;
}

export interface Me {
  identity: { sub: string; email: string; name?: string; isAdmin: boolean };
  registry: string;
  categories: Category[];
  docCatalog: {
    slug: string;
    title: string;
    kind?: string;
    /** "portal" (hosted in the portal) or "notion" (MeridianLink's existing knowledge base). */
    source?: string;
    audience?: string;
    topic?: string;
    summary?: string;
    defaults?: { hideFromCompetitors?: boolean; optIn?: boolean };
  }[];
  operationCatalog?: { id: string; summary: string; categories: string[] }[];
  memberships: Membership[];
}

/** What the current viewer is allowed to see. */
export interface Effective {
  loaded: boolean;
  isAdmin: boolean;
  previewing: Persona | null;
  categories: string[]; // approved categories
  loanTypes: string[];
  competitor: boolean;
  operations: string[]; // approved operationIds (what the gateway enforces)
  partnerName?: string;
}

// ---------------------------------------------------------------------------
// Demo personas (admin "preview as")
// ---------------------------------------------------------------------------
export interface Persona {
  id: string;
  label: string;
  partnerName: string;
  categories: string[];
  loanTypes: string[];
  competitor: boolean;
  operations: string[];
  docs?: string[]; // explicit article list; omitted = default rules
  lenderId?: string; // real approved partners: their sandbox lender (pre-fills the playground)
}

export const PERSONAS: Persona[] = [
  { id: "acme", label: "Acme Auto Leads · Auto Lead Gen", partnerName: "Acme Auto Leads", categories: ["auto-lead-gen"], loanTypes: ["VL"], competitor: false, operations: ["submitVehicleApplication", "getApplicationStatus"] },
  { id: "silverstate", label: "Silver State Title · Real Estate Settlement", partnerName: "Silver State Title", categories: ["real-estate-settlement"], loanTypes: ["HE", "ML"], competitor: false, operations: ["getApplicationStatus", "submitSettlement"] },
  { id: "safeguard", label: "SafeGuard Protection · Auto Insurance (competitor-flagged)", partnerName: "SafeGuard Protection", categories: ["auto-insurance-protection"], loanTypes: ["VL"], competitor: true, operations: ["getCollateral", "addProtectionProducts"] },
];

// ---------------------------------------------------------------------------
// Tiny external store (readable synchronously from protectedRoutes/display fns)
// ---------------------------------------------------------------------------
type State = { me: Me | null; loading: boolean; error?: string; previewId: string | null };

const PREVIEW_KEY = "ml-preview-persona";
const CUSTOM_KEY = "ml-preview-request";

/** A real access request being previewed by staff ("Preview as this partner"). */
const readCustom = (): Persona | null => {
  try {
    return JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "null");
  } catch {
    return null;
  }
};

export function findPersona(id: string | null): Persona | null {
  if (!id) return null;
  if (id.startsWith("req:")) {
    const c = typeof window !== "undefined" ? readCustom() : null;
    return c && c.id === id ? c : null;
  }
  return PERSONAS.find((p) => p.id === id) ?? null;
}

/**
 * Partner whose calls the logs should show while staff preview a real
 * approved partner: its ID. "sample" for sample personas (no real calls),
 * null when not previewing.
 */
export function previewPartnerId(previewId: string | null): string | null {
  if (!previewId) return null;
  return previewId.startsWith("req:") ? previewId.slice(4) : "sample";
}

/** Headers asking the gateway for a persona's view (honoured only for staff). */
export function previewHeaders(p: Persona | null): Record<string, string> {
  if (!p) return {};
  const h: Record<string, string> = {
    "x-ml-preview-operations": p.operations.join(","),
    "x-ml-preview-loan-type": p.loanTypes[0] ?? "VL",
    "x-ml-preview-loan-types": p.loanTypes.join(","),
    "x-ml-preview-competitor": String(p.competitor),
    "x-ml-preview-category": p.categories[0] ?? "",
  };
  if (p.docs) h["x-ml-preview-docs"] = p.docs.join(",");
  // Real approved partners: lets the gateway act as that partner (e.g. support tickets).
  if (p.id.startsWith("req:")) h["x-ml-preview-partner"] = p.id.slice(4);
  return h;
}
const readPreview = () => {
  try {
    return localStorage.getItem(PREVIEW_KEY);
  } catch {
    return null;
  }
};

// Last-known /portal/me for this tab. Zudoku evaluates top-navigation display
// rules when sign-in state settles, which is before /portal/me returns, so
// without this an access-gated tab (e.g. Support) stays hidden until the next
// navigation. It's refreshed from the gateway on every load, and the gateway
// enforces access regardless of what the nav shows.
const ME_CACHE = "ml-me-cache";
const readMeCache = (): Me | null => {
  try {
    return typeof window !== "undefined" ? (JSON.parse(sessionStorage.getItem(ME_CACHE) ?? "null") as Me | null) : null;
  } catch {
    return null;
  }
};
let state: State = { me: readMeCache(), loading: false, previewId: typeof window !== "undefined" ? readPreview() : null };
const listeners = new Set<() => void>();
// ---------------------------------------------------------------------------
// Partner-facing APIs. Loaded from the gateway (/portal/me), which reads the
// service manifest, so APIs added through Schema publishing appear here (and
// on the Approvals page) without a portal change. The list below is only used
// until that loads.
// ---------------------------------------------------------------------------
type OpInfo = { id: string; summary: string; categories: string[] };
let operations: OpInfo[] = [
  { id: "submitVehicleApplication", summary: "Submit vehicle loan application", categories: ["auto-lead-gen"] },
  { id: "getApplicationStatus", summary: "Get application status", categories: ["auto-lead-gen", "real-estate-settlement", "auto-insurance-protection"] },
  { id: "getCollateral", summary: "Get collateral details", categories: ["real-estate-settlement", "auto-insurance-protection"] },
  { id: "addProtectionProducts", summary: "Add protection products", categories: ["auto-insurance-protection"] },
  { id: "submitSettlement", summary: "Submit settlement details", categories: ["real-estate-settlement"] },
];
/** Display names by operation ID (kept in sync with the loaded catalog). */
export const OP_LABELS: Record<string, string> = Object.fromEntries(operations.map((o) => [o.id, o.summary]));
export const partnerOps = () => operations.map((o) => o.id);
/** Suggested starting set for a category: every API in that category. */
export const categoryOps = (category: string) => operations.filter((o) => o.categories.includes(category)).map((o) => o.id);

const setState = (patch: Partial<State>) => {
  if (patch.me?.operationCatalog?.length) {
    operations = patch.me.operationCatalog;
    for (const o of operations) OP_LABELS[o.id] = o.summary;
  }
  state = { ...state, ...patch };
  if ("me" in patch) {
    try {
      if (patch.me) sessionStorage.setItem(ME_CACHE, JSON.stringify(patch.me));
      else sessionStorage.removeItem(ME_CACHE);
    } catch {
      /* ignore */
    }
  }
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const partnerStore = {
  get: () => state,
  setPreview(id: string | null) {
    try {
      if (id) localStorage.setItem(PREVIEW_KEY, id);
      else localStorage.removeItem(PREVIEW_KEY);
    } catch {
      /* ignore */
    }
    setState({ previewId: id });
    // Reload so everything loaded once per page (e.g. the playground's key
    // list) reflects the new view.
    if (typeof window !== "undefined") window.location.reload();
  },
  previewRequest(p: Persona) {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(p));
    } catch {
      /* ignore */
    }
    partnerStore.setPreview(p.id);
  },
  reset: () => {
    try {
      sessionStorage.removeItem("ml-nav-reloaded"); // next sign-in may reload once again
    } catch {
      /* ignore */
    }
    setState({ me: null, loading: false, error: undefined });
  },
};

export function getEffective(): Effective {
  const { me, previewId } = state;
  const isAdmin = !!me?.identity.isAdmin;
  const persona = isAdmin ? findPersona(previewId) : null;
  if (persona) {
    return {
      loaded: true,
      isAdmin: false, // previewing = see exactly what the partner sees
      previewing: persona,
      categories: persona.categories,
      loanTypes: persona.loanTypes,
      competitor: persona.competitor,
      operations: persona.operations,
      partnerName: persona.partnerName,
    };
  }
  const approved = (me?.memberships ?? []).filter((m) => m.status === "approved");
  return {
    loaded: !!me,
    isAdmin,
    previewing: null,
    categories: [...new Set(approved.map((m) => m.category))],
    loanTypes: [...new Set(approved.flatMap((m) => m.loanTypes))],
    competitor: approved.some((m) => m.competitor),
    operations: [...new Set(approved.flatMap((m) => m.entitledOperations))],
    partnerName: approved[0]?.partnerName ?? me?.memberships[0]?.partnerName,
  };
}

export function usePartner() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  return { ...s, effective: getEffective() };
}

/** Authenticated fetch to the gateway's portal API. */
export function usePortalApi() {
  const context = useZudoku();
  return async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const req = await context.signRequest(
      new Request(`${GATEWAY_URL}${path}`, {
        ...init,
        headers: { "content-type": "application/json", ...(init.headers ?? {}) },
      }),
    );
    const res = await fetch(req);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail ?? body.title ?? `Request failed (${res.status})`);
    return body as T;
  };
}

/** What the top navigation depends on: staff or not, and which integrations are approved. */
const navSignature = (me: Me | null) =>
  me
    ? JSON.stringify([
        !!me.identity.isAdmin,
        me.memberships
          .filter((m) => m.status === "approved")
          .map((m) => m.id)
          .sort(),
      ])
    : "";

const NAV_RELOAD_KEY = "ml-nav-reloaded";
let pendingNavReload: string | null = null;
const isAuthCallback = () => typeof window !== "undefined" && /callback/i.test(window.location.pathname);

function reloadForNav(signature: string) {
  if (typeof window === "undefined") return;
  if (isAuthCallback()) {
    pendingNavReload = signature;
    return;
  }
  pendingNavReload = null;
  try {
    // At most one reload per access change, so a failure can never loop.
    if (sessionStorage.getItem(NAV_RELOAD_KEY) === signature) return;
    sessionStorage.setItem(NAV_RELOAD_KEY, signature);
  } catch {
    return; // no storage: skip rather than risk a reload loop
  }
  window.location.reload();
}

/**
 * Mounted once (via a slot). Loads /portal/me after login and re-renders the
 * router so navigation `display` rules and protected routes re-evaluate.
 */
export function PartnerContextLoader() {
  const auth = useAuth();
  const api = usePortalApi();
  const navigate = useNavigate();
  const location = useLocation();
  const { me, loading, previewId } = usePartner();

  const refresh = async () => {
    const before = navSignature(state.me);
    setState({ loading: true });
    try {
      const data = await api<Me>("/portal/me");
      setState({ me: data, loading: false, error: undefined });
      // Zudoku only decides which top-nav tabs to show on a full render, so
      // when access changes (first sign-in in this tab, a new approval),
      // reload once to show the right tabs straight away.
      if (navSignature(data) !== before) reloadForNav(navSignature(data));
    } catch (e) {
      setState({ loading: false, error: String(e) });
    }
  };

  // A reload requested during the sign-in redirect waits until it finishes.
  useEffect(() => {
    if (pendingNavReload && !isAuthCallback()) reloadForNav(pendingNavReload);
  }, [location.pathname]);

  useEffect(() => {
    // Always refresh after sign-in; a cached copy only covers the first render.
    if (auth.isAuthenticated && !loading) void refresh();
    if (!auth.isAuthenticated && !(auth as any).isPending && me) partnerStore.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.isAuthenticated]);

  // Re-render the router when entitlements change so nav + guards update.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    navigate(location.pathname + location.search + location.hash, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, previewId]);

  return null;
}

export const refreshPartner = async (api: ReturnType<typeof usePortalApi>) => {
  const data = await api<Me>("/portal/me");
  setState({ me: data, loading: false, error: undefined });
  return data;
};

// ---------------------------------------------------------------------------
// Access rules used by protectedRoutes, navigation and <Restricted>
// ---------------------------------------------------------------------------
export const can = {
  seeCategory: (categoryId: string) => {
    const e = getEffective();
    return e.isAdmin || e.categories.includes(categoryId);
  },
  seeLoanType: (lt: string) => {
    const e = getEffective();
    return e.isAdmin || e.loanTypes.includes(lt);
  },
  /** Staff, or a partner with at least one approved access request. */
  approved: () => {
    const e = getEffective();
    return e.isAdmin || e.categories.length > 0;
  },
  seeOperation: (operationId: string) => {
    const e = getEffective();
    return e.isAdmin || e.operations.includes(operationId);
  },
  seeCompetitorRestricted: () => {
    const e = getEffective();
    return e.isAdmin || (e.categories.length > 0 && !e.competitor);
  },
  admin: () => getEffective().isAdmin,
};

// Zudoku serializes navigation/route-guard callbacks, so they can't close over
// imports. Expose the checks on a global the callbacks can reach.
(globalThis as any).__mlCan = can;

// ---------------------------------------------------------------------------
// Calls the gateway can't attribute to a partner. A sandbox call without a
// valid API key is rejected (401) before the gateway knows who made it, so it
// never appears in the partner's server-side log. The playground runs in this
// browser, so we remember those responses here (this tab only) and show them
// next to the gateway log. Nothing is sent anywhere.
// ---------------------------------------------------------------------------
export type LocalCall = {
  requestId: string;
  time: string;
  method: string;
  path: string;
  status: number;
  detail: string;
  local: true;
};
const LOCAL_CALLS_KEY = "ml-unattributed-calls";

export function localCalls(): LocalCall[] {
  try {
    const all = JSON.parse(sessionStorage.getItem(LOCAL_CALLS_KEY) ?? "[]") as LocalCall[];
    const cutoff = Date.now() - 24 * 3600 * 1000;
    return all.filter((c) => Date.parse(c.time) > cutoff);
  } catch {
    return [];
  }
}

if (typeof window !== "undefined" && !(window as any).__mlFetchRecorder) {
  (window as any).__mlFetchRecorder = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await original(input, init);
    try {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const gateway = new URL(GATEWAY_URL);
      if (url.host === gateway.host && !url.pathname.startsWith("/portal") && res.status === 401) {
        const body = await res.clone().json().catch(() => ({}) as any);
        const call: LocalCall = {
          requestId: res.headers.get("zp-rid") ?? `local-${Date.now()}`,
          time: new Date().toISOString(),
          method: (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(),
          path: url.pathname,
          status: res.status,
          detail: String(body.detail ?? body.title ?? "Missing or invalid API key"),
          local: true,
        };
        sessionStorage.setItem(LOCAL_CALLS_KEY, JSON.stringify([call, ...localCalls()].slice(0, 25)));
        window.dispatchEvent(new Event("ml-local-calls"));
      }
    } catch {
      // Never let logging break a request.
    }
    return res;
  };
}
