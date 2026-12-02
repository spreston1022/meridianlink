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
  whitelistUrls: string[];
  uiAccess: "none" | "requested" | "approved" | "denied";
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
}

export interface Me {
  identity: { sub: string; email: string; name?: string; isAdmin: boolean };
  registry: string;
  categories: Category[];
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
const readPreview = () => {
  try {
    return localStorage.getItem(PREVIEW_KEY);
  } catch {
    return null;
  }
};

let state: State = { me: null, loading: false, previewId: typeof window !== "undefined" ? readPreview() : null };
const listeners = new Set<() => void>();
const setState = (patch: Partial<State>) => {
  state = { ...state, ...patch };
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
    // The API reference is fetched per viewer, so reload to fetch the persona's.
    if (typeof window !== "undefined") window.location.reload();
  },
  reset: () => setState({ me: null, loading: false, error: undefined }),
};

export function getEffective(): Effective {
  const { me, previewId } = state;
  const isAdmin = !!me?.identity.isAdmin;
  const persona = isAdmin && previewId ? PERSONAS.find((p) => p.id === previewId) ?? null : null;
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

// ---------------------------------------------------------------------------
// Per-viewer API reference
// ---------------------------------------------------------------------------
// The API reference is loaded from the gateway (GET /portal/openapi.json),
// which trims it to the operations this viewer is approved for. Zudoku fetches
// URL-based specs with a plain fetch(), so sign that one request with the
// viewer's portal login here.
export const SPEC_URL = `${GATEWAY_URL}/portal/openapi.json`;

type Signer = (req: Request) => Promise<Request>;
let signer: Signer | null = null;
let signerReady: () => void = () => {};
const signerPromise = new Promise<void>((resolve) => (signerReady = resolve));
const setSigner = (s: Signer) => {
  signer = s;
  signerReady();
};

/**
 * Zudoku plugin that gives the spec fetch access to the viewer's login. It
 * runs at startup, before any page or navigation loads (the API navigation
 * itself waits on the spec, so a React component would mount too late).
 */
export const specSignerPlugin = {
  initialize: (context: {
    signRequest: Signer;
    getAuthState: () => { isPending: boolean; isAuthenticated: boolean };
  }) => {
    setSigner(async (req) => {
      // On page load the IdP session is still being restored; wait for it.
      // For a signed-out viewer this times out and the request goes unsigned.
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const st = context.getAuthState();
        if (!st.isPending && st.isAuthenticated) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      return context.getAuthState().isAuthenticated ? context.signRequest(req) : req;
    });
  },
};

const isSpecRequest = (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    return new URL(url, "http://localhost").pathname.endsWith("/portal/openapi.json");
  } catch {
    return false;
  }
};

// Server-side (build-time prerender and SSR) there's no viewer, so render an
// empty reference. This also keeps API details out of the static search index.
if (typeof window === "undefined" && !(globalThis as any).__mlSpecFetch) {
  (globalThis as any).__mlSpecFetch = true;
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    isSpecRequest(input)
      ? new Response(
          JSON.stringify({ openapi: "3.0.3", info: { title: "My APIs", version: "1.0.0", description: "Sign in to see the APIs enabled for your account." }, paths: {} }),
          { headers: { "content-type": "application/json" } },
        )
      : originalFetch(input, init);
}

if (typeof window !== "undefined" && !(window as any).__mlSpecFetch) {
  (window as any).__mlSpecFetch = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isSpecRequest(input)) return originalFetch(input, init);

    // Wait (briefly) for the login to be available.
    await Promise.race([signerPromise, new Promise((r) => setTimeout(r, 8000))]);
    // Always the runtime gateway URL (the config value is resolved at build time).
    let req = new Request(SPEC_URL, { method: "GET", cache: "no-store" });
    if (signer) {
      try {
        req = await signer(req);
      } catch {
        /* not signed in: the gateway answers 401 and the page asks to sign in */
      }
    }
    // A staff "preview as" choice only applies once /portal/me confirms the
    // viewer is staff, so wait for it before deciding which spec to ask for.
    // Fetch it here rather than waiting on the header loader, which may only
    // render after the API navigation (and so this request) has loaded.
    if (state.previewId && !state.me && signer) {
      try {
        const res = await originalFetch(await signer(new Request(`${GATEWAY_URL}/portal/me`)));
        if (res.ok) setState({ me: (await res.json()) as Me });
      } catch {
        /* fall through: no preview */
      }
    }
    const persona = getEffective().previewing;
    if (persona) {
      req.headers.set("x-ml-preview-operations", persona.operations.join(","));
      req.headers.set("x-ml-preview-loan-type", persona.loanTypes[0] ?? "VL");
    }
    return originalFetch(req);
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
    setState({ loading: true });
    try {
      const data = await api<Me>("/portal/me");
      setState({ me: data, loading: false, error: undefined });
    } catch (e) {
      setState({ loading: false, error: String(e) });
    }
  };

  useEffect(() => {
    if (auth.isAuthenticated && !me && !loading) void refresh();
    if (!auth.isAuthenticated && me) partnerStore.reset();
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
