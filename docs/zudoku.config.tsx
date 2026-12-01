import type { ZudokuConfig } from "zudoku";
import { ApprovalsPage } from "./src/ApprovalsPage";
import { HomePage } from "./src/HomePage";
import { OnboardingPage } from "./src/OnboardingPage";
import { PartnerContextLoader } from "./src/partner-context";
import { PreviewAs } from "./src/PreviewAs";
import { Restricted } from "./src/Restricted";
import { TrainingComplete } from "./src/TrainingComplete";

/**
 * MeridianLink Consumer Partner Portal (POC)
 *
 * RBAC model:
 *   - Identity: Auth0 (demo tenant). Swap for MeridianLink's IdP.
 *   - Entitlements: partner registry on the gateway (/portal/me): integration
 *     category, loan types, competitor flag, tier, lender.
 *   - Docs, API reference, KB articles and nav items are shown/hidden per
 *     entitlement below; the gateway independently enforces the same rules on
 *     every API call (deny by default).
 */

// NOTE: Zudoku serializes `display` and `protectedRoutes` callbacks into the
// client bundle, so each one must be self-contained (no closures/imports).
// They read the partner's entitlements from `globalThis.__mlCan`, which is
// set by ./src/partner-context.tsx.

const config: ZudokuConfig = {
  site: {
    title: "MeridianLink Partner Portal",
  },
  metadata: {
    title: "MeridianLink Partner Portal",
    description: "Consumer Partner Portal and Sandbox (proof of concept)",
  },
  theme: {
    light: { primary: "#0a6fb5", primaryForeground: "#ffffff" },
    dark: { primary: "#27b8e6", primaryForeground: "#04223a" },
  },
  search: { type: "pagefind" },

  navigation: [
    {
      type: "category",
      label: "Get Started",
      items: [
        { type: "custom-page", path: "/", label: "Partner journey", icon: "map", element: <HomePage /> },
        { type: "custom-page", path: "/onboarding", label: "Onboarding & access", icon: "clipboard-check", element: <OnboardingPage /> },
        {
          type: "category",
          label: "Technical training",
          icon: "graduation-cap",
          display: "auth",
          items: ["training/marketplace-apis", "training/implementation-process", "training/integration-patterns"],
        },
      ],
    },
    {
      type: "category",
      label: "API Reference",
      display: "auth",
      items: [
        {
          type: "link",
          label: "Auto Lead Gen",
          icon: "car",
          to: "/api-auto-lead-gen",
          display: () => !!(globalThis as any).__mlCan?.seeCategory("auto-lead-gen"),
        },
        {
          type: "link",
          label: "Real Estate Settlement",
          icon: "house",
          to: "/api-real-estate-settlement",
          display: () => !!(globalThis as any).__mlCan?.seeCategory("real-estate-settlement"),
        },
        {
          type: "link",
          label: "Auto Insurance & Protection",
          icon: "shield-check",
          to: "/api-auto-insurance-protection",
          display: () => !!(globalThis as any).__mlCan?.seeCategory("auto-insurance-protection"),
        },
        {
          type: "link",
          label: "Full catalog (staff)",
          icon: "lock",
          to: "/api-all",
          display: () => !!(globalThis as any).__mlCan?.admin(),
        },
        { type: "doc", file: "api/postman", icon: "download" },
      ],
    },
    {
      type: "category",
      label: "Knowledge Base",
      display: "auth",
      items: [
        "kb/platform-overview",
        { type: "doc", file: "kb/vehicle-collateral-mapping", display: () => !!(globalThis as any).__mlCan?.seeLoanType("VL") },
        { type: "doc", file: "kb/settlement-fee-codes", display: () => !!(globalThis as any).__mlCan?.seeCategory("real-estate-settlement") },
        { type: "doc", file: "kb/2027-roadmap", display: () => !!(globalThis as any).__mlCan?.seeCompetitorRestricted() },
      ],
    },
    {
      type: "category",
      label: "Validation",
      display: "auth",
      items: ["validation/request-viewer", "validation/schema-changes"],
    },
    {
      type: "custom-page",
      path: "/admin/approvals",
      label: "Approvals",
      element: <ApprovalsPage />,
      display: () => !!(globalThis as any).__mlCan?.admin(),
    },
  ],

  protectedRoutes: {
    "/onboarding": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/training/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/validation/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/api/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/kb/platform-overview": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/kb/vehicle-collateral-mapping": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeLoanType("VL") ? true : reasonCode.FORBIDDEN,
    "/kb/settlement-fee-codes": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("real-estate-settlement") ? true : reasonCode.FORBIDDEN,
    "/kb/2027-roadmap": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCompetitorRestricted() ? true : reasonCode.FORBIDDEN,
    "/api-auto-lead-gen": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("auto-lead-gen") ? true : reasonCode.FORBIDDEN,
    "/api-auto-lead-gen/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("auto-lead-gen") ? true : reasonCode.FORBIDDEN,
    "/api-real-estate-settlement": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("real-estate-settlement") ? true : reasonCode.FORBIDDEN,
    "/api-real-estate-settlement/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("real-estate-settlement") ? true : reasonCode.FORBIDDEN,
    "/api-auto-insurance-protection": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("auto-insurance-protection") ? true : reasonCode.FORBIDDEN,
    "/api-auto-insurance-protection/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.seeCategory("auto-insurance-protection") ? true : reasonCode.FORBIDDEN,
    "/api-all": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.admin() ? true : reasonCode.FORBIDDEN,
    "/api-all/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.admin() ? true : reasonCode.FORBIDDEN,
    "/admin/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.admin() ? true : reasonCode.FORBIDDEN,
  },

  // XSD-generated, category-filtered OpenAPI (see scripts/generate-api.mjs).
  apis: [
    { type: "file", input: "./apis/auto-lead-gen.oas.json", path: "/api-auto-lead-gen" },
    { type: "file", input: "./apis/real-estate-settlement.oas.json", path: "/api-real-estate-settlement" },
    { type: "file", input: "./apis/auto-insurance-protection.oas.json", path: "/api-auto-insurance-protection" },
    { type: "file", input: "./apis/all.oas.json", path: "/api-all" },
  ],

  slots: {
    "head-navigation-end": () => (
      <>
        <PartnerContextLoader />
        <PreviewAs />
      </>
    ),
  },

  mdx: {
    components: { Restricted, TrainingComplete },
  },

  authentication: {
    // Demo Auth0 tenant provided by Zuplo. Replace with MeridianLink's IdP.
    // No `audience`: the demo client isn't allowed to request one, so access
    // tokens are opaque. The gateway validates them via the IdP's /userinfo.
    type: "auth0",
    domain: "auth.zuplo.site",
    clientId: "f8I87rdsCRo4nU2FHf0fHVwA9P7xi7Ml",
  },

  // Keys are issued by MeridianLink on approval (never self-created), and
  // partners can view/roll them here. Each key is scoped to one lender.
  apiKeys: {
    enabled: true,
    // Served by the gateway (/portal/keys) from the partner registry, so it
    // works with any IdP token format. Partners can view/copy keys; issuing and
    // rotating stays with MeridianLink.
    getConsumers: async (context) => {
      const gateway =
        (import.meta.env.ZUPLO_PUBLIC_GATEWAY_URL as string | undefined) ??
        (import.meta.env.ZUPLO_SERVER_URL as string | undefined) ??
        "http://localhost:9000";
      const res = await fetch(await context.signRequest(new Request(`${gateway}/portal/keys`)));
      if (!res.ok) throw new Error("Could not load your API keys");
      const body = (await res.json()) as {
        data: { id: string; label: string; apiKeys: { id: string; key: string; description?: string; createdOn: string; expiresOn?: string }[] }[];
      };
      return body.data.map((c) => ({ id: c.id, label: c.label, apiKeys: c.apiKeys, key: c.apiKeys[0] }));
    },
    rollKey: undefined,
    deleteKey: undefined,
    updateKeyDescription: undefined,
  },
};

export default config;
