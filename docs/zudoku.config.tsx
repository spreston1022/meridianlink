import "./brand.css";
import type { ZudokuConfig } from "zudoku";
import { ApprovalsPage } from "./src/ApprovalsPage";
import { SchemaPublishingPage } from "./src/SchemaPublishingPage";
import { HomePage } from "./src/HomePage";
import { OnboardingPage } from "./src/OnboardingPage";
import { PartnerContextLoader } from "./src/partner-context";
import { ApiReferencePage } from "./src/ApiReferencePage";
import { KnowledgeBasePage } from "./src/KnowledgeBasePage";
import { SupportPage } from "./src/SupportPage";
import { CallLogPage } from "./src/CallLogPage";
import { VersionCheck } from "./src/VersionCheck";
import { PreviewAs } from "./src/PreviewAs";
import { SiteGate } from "./src/SiteGate";
import { Restricted } from "./src/Restricted";
import { ModuleRead, TrainingComplete } from "./src/TrainingComplete";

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
    logo: {
      src: { light: "/ml-wordmark-light.svg", dark: "/ml-wordmark-dark.svg" },
      alt: "MeridianLink Partner Portal",
      width: "210px",
    },
  },
  metadata: {
    title: "MeridianLink Partner Portal",
    description: "Consumer Partner Portal and Sandbox (proof of concept)",
  },
  // MeridianLink brand: navy base, logo cyan/green accents, Roboto (see brand.css).
  theme: {
    fonts: { sans: "Roboto" },
    light: {
      background: "#ffffff",
      foreground: "#16222b",
      card: "#ffffff",
      primary: "#004268",
      primaryForeground: "#ffffff",
      secondary: "#eef4f7",
      secondaryForeground: "#004268",
      muted: "#f3f6f8",
      mutedForeground: "#5d6871",
      accent: "#e4f3f9",
      accentForeground: "#004268",
      border: "#dbe3e8",
      input: "#cfd9df",
      ring: "#00a3d9",
      radius: "0.75rem",
    },
    dark: {
      background: "#04182a",
      foreground: "#e6eef3",
      card: "#082338",
      popover: "#082338",
      primary: "#3fb8e6",
      primaryForeground: "#03253b",
      secondary: "#0c2f48",
      secondaryForeground: "#e6eef3",
      muted: "#0c2a40",
      mutedForeground: "#9fb0bb",
      accent: "#0e3854",
      accentForeground: "#e6eef3",
      border: "#173d57",
      input: "#1d4664",
      ring: "#3fb8e6",
      radius: "0.75rem",
    },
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
          // One reference per viewer, built by the gateway from the
          // operations MeridianLink approved for them (staff: everything).
          type: "custom-page",
          path: "/reference",
          label: "My APIs",
          icon: "book-open",
          element: <ApiReferencePage />,
        },
        {
          // Approved partners (and staff) only; the gateway enforces it too.
          type: "custom-page",
          path: "/calls",
          label: "My API calls",
          icon: "activity",
          element: <CallLogPage />,
          display: () => !!(globalThis as any).__mlCan?.approved(),
        },
        { type: "doc", file: "api/postman", icon: "download" },
        // XSD change report (generated); validation itself happens in the playground + gateway logs.
        { type: "doc", file: "validation/schema-changes", label: "Schema changes", icon: "git-compare" },
      ],
    },
    {
      // Articles are served per partner by the gateway (enabled on the
      // Approvals page), so they never ship in the public site bundle.
      type: "custom-page",
      path: "/kb",
      label: "Knowledge Base",
      element: <KnowledgeBasePage />,
      display: "auth",
    },
    {
      // Tickets filed into MeridianLink's ticketing system (Notion stands in for Jira / Salesforce).
      type: "custom-page",
      path: "/support",
      label: "Support",
      element: <SupportPage />,
      display: () => !!(globalThis as any).__mlCan?.approved(),
    },
    {
      type: "custom-page",
      path: "/admin/approvals",
      label: "Approvals",
      element: <ApprovalsPage />,
      display: () => !!(globalThis as any).__mlCan?.admin(),
    },
    {
      type: "custom-page",
      path: "/admin/schema",
      label: "Schema",
      element: <SchemaPublishingPage />,
      display: () => !!(globalThis as any).__mlCan?.admin(),
    },
  ],

  protectedRoutes: {
    "/onboarding": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/training/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/validation/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/api/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/reference": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/kb": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/support": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.approved() ? true : reasonCode.FORBIDDEN,
    "/_playground": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/_playground/*": ({ auth, reasonCode }: any) => (auth.isAuthenticated ? true : reasonCode.UNAUTHORIZED),
    "/calls": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.approved() ? true : reasonCode.FORBIDDEN,
    "/admin/*": ({ auth, reasonCode }: any) =>
      !auth.isAuthenticated ? reasonCode.UNAUTHORIZED : (globalThis as any).__mlCan?.admin() ? true : reasonCode.FORBIDDEN,
  },

  // Loads Zudoku's OpenAPI plugin only for its built-in playground, used by
  // "Open in Playground" on My APIs (the reference itself is built per
  // partner by the gateway). The placeholder spec has no operations.
  apis: [
    {
      type: "raw",
      input: JSON.stringify({ openapi: "3.0.3", info: { title: "Playground", version: "1" }, paths: {} }),
      path: "/_playground",
    } as any,
  ],

  slots: {
    "head-navigation-end": () => (
      <>
        <PartnerContextLoader />
        <VersionCheck />
        <PreviewAs />
        <SiteGate />
      </>
    ),
  },

  mdx: {
    components: { Restricted, TrainingComplete, ModuleRead },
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
      // Staff previewing an approved partner only see that partner's key.
      let preview: string | null = null;
      try {
        preview = localStorage.getItem("ml-preview-persona");
      } catch {
        /* storage unavailable */
      }
      const keys = preview?.startsWith("req:") ? body.data.filter((c) => c.id === preview!.slice(4)) : body.data;
      return keys.map((c) => ({ id: c.id, label: c.label, apiKeys: c.apiKeys, key: c.apiKeys[0] }));
    },
    rollKey: undefined,
    deleteKey: undefined,
    updateKeyDescription: undefined,
  },
};

export default config;
