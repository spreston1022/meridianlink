# MeridianLink Consumer Partner Portal & Sandbox: POC

A Zuplo proof of concept for MeridianLink's *Consumer Partner Portal and Sandbox* requirements:
a Zuplo API gateway in front of the Consumer APIs plus a Zudoku developer portal.

It covers the three things the discovery call asked to see, plus the gateway controls from the
requirements doc:

1. **RBAC in the portal.** Partners see different APIs, docs, KB articles and *sections inside
   articles*, based on integration category, loan type and competitor status (not just per API).
2. **Human-in-the-loop approval.** Partners self-serve onboarding, then request a sandbox lender.
   Nothing is provisioned and no key exists until a MeridianLink admin approves.
3. **Non-OpenAPI APIs.** XSD + sample XML is the only source of truth. OpenAPI, the try-it console,
   Postman collections, validation rules and an XSD change report are all generated from it.

## Requirements coverage

| Req | What the POC shows | Where |
| --- | --- | --- |
| R1 Onboarding | Guided steps: account → NDA → business case → training → access request | `docs/src/OnboardingPage.tsx` |
| R2 API docs from XSD | `npm run generate` turns XSD + samples into OpenAPI 3.1 (with `xml` annotations), split by category, served per partner by the gateway (`GET /portal/openapi.json`, trimmed to the operations they're approved for), plus Postman collections | `scripts/generate-api.mjs`, `modules/spec-filter.ts`, `api-source/` |
| R3 Try-it | Playground pre-filled with the XSD sample XML, signed with the partner's own lender key | API Reference pages |
| R4 Sandbox lender requests | Request → admin approves → lender "provisioned" from category template → key issued | `modules/portal-api.ts` |
| R5 Validation tools | XSD validation at the gateway (400 + missing paths), deprecation and version-mismatch headers, generated XSD diff page | `modules/xsd-validation.ts`, `/validation/*` |
| R6 Knowledge base | Searchable KB with article-level visibility | `docs/pages/kb` |
| R7 Content restriction beyond the API | `<Restricted loanTypes categories hideFromCompetitors>` in docs, plus a **response-level** loan-type guard at the gateway | `docs/src/Restricted.tsx`, `modules/loan-type-guard.ts` |
| R8 Entitlements | Deny by default; the operation must be on the partner's approved list, which MeridianLink picks operation by operation on the Approvals page (internal operations can never be granted); lender in path must match the key's lender. Blocked calls are logged, alerted (webhook) and added to the partner's audit trail | `modules/entitlements.ts`, `modules/audit.ts` |
| R9 UI access requests | Checkbox on the request; admin grants it limited to the partner's own lender | Onboarding + Approvals |
| R10 Audit & reporting | Structured `ml.audit` / `ml.entitlement.blocked` logs; per-partner audit trail in the console | Approvals page |
| R11/R12 Rate limits & tiers | sandbox 30 / pilot 120 / production 600 req/min, keyed per partner + environment; tier change is a metadata edit, no redeploy | `modules/rate-limit.ts` |

**Single source of truth:** each partner's access request *is* a Zuplo API key consumer. Its
metadata (category, loan types, tier, lender, status, competitor flag, history) drives the approval
UI, and at runtime the gateway reads the same metadata as `request.user.data`. Nothing needs syncing.

## Layout

```
api-source/                 ← MeridianLink maintains only this
  consumer-api.xsd            service schema (v1.2)
  history/…v1.1.xsd           previous release (for the change report)
  samples/*.xml               sample requests/responses
  service-manifest.json       operation → path, XSD root, integration categories
scripts/generate-api.mjs    ← XSD → OpenAPI / Postman / rules / diff
config/routes.oas.json      ← GENERATED gateway routes
config/portal.oas.json        onboarding + approval API used by the portal
modules/                      gateway policies + handlers
  generated/spec.ts         ← GENERATED full spec; the gateway trims it per partner
docs/                         Zudoku developer portal
  public/postman/*.json     ← GENERATED Postman collections
  src/                        custom pages (journey, onboarding, approvals), RBAC helpers
```

`.github/workflows/generate-from-xsd.yml` reruns the generator whenever `api-source/` changes, so
docs, try-it, Postman and gateway validation update from one schema commit.

## Running it

```bash
npm install
npm run generate                 # after any change under api-source/
npx zuplo link                   # once: links the API key bucket for local dev
npx zuplo dev                    # gateway :9000, portal :9200
```

Deployed on Zuplo (this repo is connected via GitHub), set these environment variables:

| Var | Purpose |
| --- | --- |
| `ZUPLO_DEVELOPER_API_KEY` | Lets approvals create consumers + issue keys. Without it an in-memory registry is used (keys aren't real). |
| `ADMIN_EMAIL_DOMAINS` / `ADMIN_EMAILS` | Who's MeridianLink staff (verified email). Default domains: `meridianlink.com,zuplo.com`. |
| `ALERT_WEBHOOK_URL` | Optional Slack/Teams webhook for blocked-call alerts. |

Login uses Zuplo's demo Auth0 tenant (sign up with any email or Google). Swap in MeridianLink's IdP
in `docs/zudoku.config.tsx` + the `portal-user-auth` policy.

## Demo script (~15 min)

1. **Landing page (anonymous):** partner journey, the 7 gated stages. Only public pages are visible.
2. **Sign up as a partner** (e.g. a personal Gmail) → *Onboarding*: accept NDA, business case,
   pick **Auto Lead Gen**, complete training, request a sandbox lender + UI access → *pending*.
   API Reference / KB entitlement-gated pages are still hidden.
3. **Sign in as MeridianLink staff** (verified `@zuplo.com`) → **Approvals**: review the request,
   pick tier, flag competitor, approve. The lender is provisioned from the template, a lender-scoped
   key is issued, and the decision is written to the audit trail.
4. Back as the partner: Auto Lead Gen API Reference appears. Only its 2 endpoints, not the others.
   Open **Submit vehicle loan application → Test request**: sample XML is pre-filled from the
   XSD and the key is auto-selected. Download the Postman collection.
5. **Gateway enforcement** (try-it or curl with the partner key):
   - change `lenderId` → `403 lender_scope`
   - call `/applications/APP-HE-…/status` (home equity record) → `403 loan_type` (content restriction on data, not just endpoints)
   - call `/settlement` or `/decision` → `403 endpoint_not_entitled`
   - remove `<MonthlyIncome>` → `400` listing the missing XSD path
   - add `<DealerCode>` + `X-ML-Schema-Version: 1.1` → `201` with deprecation + version-mismatch headers
   - loop 30+ calls → `429` (sandbox tier)

   Back in Approvals, the partner shows a red "N blocked calls" badge with the audit entries.
6. **Staff "view as" switcher** (header): flip between Acme (Auto Lead Gen), Silver State Title
   (Real Estate) and SafeGuard (competitor-flagged). The same KB article shows different sections,
   and the 2027 roadmap disappears for the competitor.
7. **XSD → everything:** edit `api-source/consumer-api.xsd` (e.g. deprecate a field), run
   `npm run generate`. The API reference, Postman, gateway validation and the
   **XSD change report** all update.

## POC shortcuts (what production would change)

- The sandbox backend is a mock (`modules/mock-consumer-api.ts`) that echoes the sample payloads.
  In production, swap it for a URL-forward handler to MeridianLink's test environment. Policies stay as they are.
- Lender provisioning from a template is simulated (returns a lender ID + template name). In production
  it would call MeridianLink's lender-creation API, or a Zuplo-orchestrated workflow.
- Portal entitlements are loaded from `/portal/me` after login. In production, stamp them into the ID token
  with an IdP action so SSR route protection can enforce them server-side as well. The gateway
  already enforces everything independently.
- Training completion is tracked in the browser. A real LMS/quiz would post completion to the registry.
