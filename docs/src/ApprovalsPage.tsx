/**
 * MeridianLink approvals console (human in the loop): R4, R8, R9, R10, R12.
 *
 * Approve → provision sandbox lender from the category template → issue a
 * lender-scoped API key with the chosen tier. Every decision and every
 * blocked call is recorded on the partner's audit trail.
 */
import { useEffect, useState } from "react";
import { Button, Head } from "zudoku/components";
import { Membership, partnerStore, usePartner, usePortalApi } from "./partner-context";
import { fmt, OP_LABELS, OpPicker, Panel, Pill, statusTone } from "./ui";

const TIER_LIMITS: Record<string, string> = { sandbox: "30 req/min", pilot: "120 req/min", production: "600 req/min" };

function RequestRow({ r, onChange }: { r: Membership; onChange: () => void }) {
  const api = usePortalApi();
  const [tier, setTier] = useState(r.tier ?? "sandbox");
  const [competitor, setCompetitor] = useState(r.competitor);
  const [approveUi, setApproveUi] = useState(true);
  const enabled = r.status === "approved" ? r.entitledOperations : [];
  const [ops, setOps] = useState<string[]>(r.status === "approved" ? r.entitledOperations : r.apis);
  const opsChanged = [...ops].sort().join() !== [...enabled].sort().join();

  // Knowledge-base articles: pre-ticked from the default rules, override freely.
  const { me } = usePartner();
  const catalog = me?.docCatalog ?? [];
  const [docs, setDocs] = useState<string[]>(r.docs);
  const [docsTouched, setDocsTouched] = useState(false);
  const docsChanged = r.status === "approved" && [...docs].sort().join() !== [...r.docs].sort().join();
  const toggleCompetitor = (on: boolean) => {
    setCompetitor(on);
    // Until the approver edits the list, keep following the default rules.
    if (!docsTouched) {
      setDocs(on ? docs.filter((d) => !catalog.find((c) => c.slug === d)?.defaults?.hideFromCompetitors) : r.suggestedDocs);
    }
  };
  const preview = () => {
    partnerStore.previewRequest({
      id: `req:${r.id}`,
      label: `${r.partnerName} · this request (preview)`,
      partnerName: r.partnerName,
      categories: [r.category],
      loanTypes: r.loanTypes,
      competitor,
      operations: ops,
      docs,
      lenderId: r.lenderId ?? undefined,
    });
    // Full load: previewing drops staff rights, so the Approvals route would
    // otherwise show "Access denied" before the client-side redirect ran.
    window.location.assign("/reference");
  };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const act = async (path: string, method: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/portal/access-requests/${r.id}${path}`, { method, body: JSON.stringify(body) });
      window.dispatchEvent(new Event("ml-approvals-changed"));
      onChange();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {r.partnerName} <span className="text-sm font-normal text-muted-foreground">· {r.categoryName}</span>
          {r.competitor && <Pill tone="red">competitor</Pill>}
          {r.violationCount > 0 && <Pill tone="red">{r.violationCount} blocked call{r.violationCount > 1 ? "s" : ""}</Pill>}
        </span>
      }
      right={<Pill tone={statusTone(r.status)}>{r.status}</Pill>}
    >
      <div className="grid gap-4 text-sm md:grid-cols-3">
        <div className="space-y-1">
          <div><span className="text-muted-foreground">Requested by</span> {r.requestedBy}</div>
          <div><span className="text-muted-foreground">On</span> {fmt(r.requestedAt)}</div>
          <div><span className="text-muted-foreground">NDA</span> {r.ndaAcceptedAt ? "✓ accepted" : "✗"} · <span className="text-muted-foreground">Training</span> {r.trainingCompletedAt ? "✓" : "✗"}</div>
          <div>
            <span className="text-muted-foreground">UI access</span> <Pill tone={statusTone(r.uiAccess)}>{r.uiAccess}</Pill>
            {r.uiGroup && <span className="ml-1 font-mono text-xs text-muted-foreground">IdP group {r.uiGroup}</span>}
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-muted-foreground">Business case</div>
          <div className="italic">{r.businessCase}</div>
          {r.whitelistUrls.length > 0 && (
            <div><span className="text-muted-foreground">Whitelist</span> <code className="text-xs">{r.whitelistUrls.join(", ")}</code></div>
          )}
        </div>
        <div className="space-y-1">
          <div><span className="text-muted-foreground">APIs requested</span></div>
          <div className="flex flex-wrap gap-1">{r.apis.map((a) => <Pill key={a}>{OP_LABELS[a] ?? a}</Pill>)}</div>
          {r.status === "approved" && (
            <>
              <div><span className="text-muted-foreground">APIs enabled</span></div>
              <div className="flex flex-wrap gap-1">{enabled.map((a) => <Pill key={a} tone="green">{OP_LABELS[a] ?? a}</Pill>)}</div>
            </>
          )}
          {r.lenderId && <div><span className="text-muted-foreground">Lender</span> {r.lenderId} ({r.lenderName})</div>}
          {r.tier && <div><span className="text-muted-foreground">Tier</span> {r.tier} · {TIER_LIMITS[r.tier]}</div>}
        </div>
      </div>

      {(r.status === "pending" || r.status === "approved") && (
        <div className="mt-4 border-t pt-4 text-sm">
          <div className="mb-2 font-medium">
            APIs to enable <span className="font-normal text-muted-foreground">· enforced by the gateway and used to build this partner's API reference</span>
          </div>
          <OpPicker value={ops} onChange={setOps} highlight={r.apis} highlightLabel="requested" disabled={busy} />

          <div className="mb-2 mt-4 font-medium">
            Docs to enable <span className="font-normal text-muted-foreground">· knowledge-base articles served to this partner by the gateway</span>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">
            Articles tagged <b>KB</b> stay in MeridianLink's existing knowledge base (Notion in this demo, Salesforce in production).
            Client-facing ones are shared only when you tick them; partner-only ones are on by default.
          </p>
          <div className="flex flex-wrap gap-2">
            {catalog.map((c) => (
              <label key={c.slug} className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${docs.includes(c.slug) ? "border-primary" : ""}`}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={docs.includes(c.slug)}
                  onChange={(e) => {
                    setDocsTouched(true);
                    setDocs(e.target.checked ? [...docs, c.slug] : docs.filter((d) => d !== c.slug));
                  }}
                />
                {c.title}
                {(c as any).kind === "pdf" && <span className="rounded bg-muted px-1 text-[10px] uppercase">pdf</span>}
                {c.source === "notion" && (
                  <span
                    className="rounded bg-muted px-1 text-[10px] uppercase"
                    title={`Lives in MeridianLink's existing knowledge base (Notion stands in for Salesforce). ${c.audience ?? ""}`}
                  >
                    KB · {c.audience === "Partner-only" ? "partner-only" : "client-facing"}
                  </span>
                )}
                {r.suggestedDocs.includes(c.slug) && <span className="text-muted-foreground">· default</span>}
              </label>
            ))}
          </div>
          <div className="mt-3">
            <Button variant="outline" size="sm" onClick={preview}>
              Preview as this partner
            </Button>
            <span className="ml-2 text-xs text-muted-foreground">Shows the APIs and docs ticked above, before you save.</span>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4 text-sm">
        <label className="flex items-center gap-1">
          Tier
          <select className="rounded-md border bg-background px-2 py-1" value={tier} onChange={(e) => setTier(e.target.value as any)}>
            {Object.keys(TIER_LIMITS).map((t) => <option key={t} value={t}>{t} ({TIER_LIMITS[t]})</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={competitor} onChange={(e) => toggleCompetitor(e.target.checked)} /> Competitor
        </label>
        {r.status === "pending" && r.uiAccess === "requested" && (
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={approveUi} onChange={(e) => setApproveUi(e.target.checked)} /> Grant lender UI access
            <span className="text-muted-foreground">· adds {r.requestedBy} to lender-ui:&lt;their lender&gt; in the identity provider (SSO, own lender only)</span>
          </label>
        )}
        <div className="flex-1" />
        {r.status === "pending" && (
          <>
            <Button variant="outline" disabled={busy} onClick={() => act("/reject", "POST", { reason: "Not a fit at this time" })}>Reject</Button>
            <Button disabled={busy || ops.length === 0} onClick={() => act("/approve", "POST", { tier, competitor, approveUi, operations: ops, docs })}>
              Approve &amp; provision sandbox
            </Button>
          </>
        )}
        {r.status === "approved" && (
          <>
            <Button variant="outline" asChild><a href={`/calls?partner=${encodeURIComponent(r.id)}`}>View API calls</a></Button>
            <Button variant="outline" disabled={busy} onClick={() => act("", "PATCH", { status: "revoked" })}>Revoke</Button>
            <Button
              disabled={busy || ops.length === 0 || (tier === r.tier && competitor === r.competitor && !opsChanged && !docsChanged)}
              onClick={() => act("", "PATCH", { tier, competitor, operations: ops, docs })}
            >
              Save entitlement change
            </Button>
          </>
        )}
      </div>
      {err && <div className="mt-2 text-sm text-red-600">{err}</div>}

      {r.history && r.history.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Audit trail ({r.history.length})</summary>
          <ul className="mt-2 space-y-1">
            {[...r.history].reverse().map((h, i) => (
              <li key={i} className={`font-mono text-xs ${h.action === "blocked" ? "text-red-600" : ""}`}>
                {fmt(h.at)} · {h.actor} · <b>{h.action}</b> {h.detail && `· ${h.detail}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

export function ApprovalsPage() {
  const api = usePortalApi();
  const { effective } = usePartner();
  const [data, setData] = useState<{ registry: string; requests: Membership[] } | null>(null);
  const [filter, setFilter] = useState<"pending" | "approved" | "all">("pending");
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api<{ registry: string; requests: Membership[] }>("/portal/access-requests")
      .then(setData)
      .catch((e) => setError(e.message));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = (data?.requests ?? []).filter((r) => filter === "all" || r.status === filter);
  const count = (s: string) => (data?.requests ?? []).filter((r) => r.status === s).length;

  return (
    <div className="mx-auto max-w-5xl py-10">
      <Head><title>Access approvals</title></Head>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Access approvals</h1>
          <p className="text-muted-foreground">
            Partner sandbox, API and UI access requests. Approval provisions a lender from the category template and issues a lender-scoped key.
          </p>
        </div>
        <div className="flex gap-1 rounded-md border p-1 text-sm">
          {(["pending", "approved", "all"] as const).map((f) => (
            <button key={f} className={`rounded px-3 py-1 ${filter === f ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setFilter(f)}>
              {f} {f !== "all" && `(${count(f)})`}
            </button>
          ))}
        </div>
      </div>
      {effective.previewing && (
        <div className="mb-4 text-sm text-amber-600">Exit "preview as" to manage approvals.</div>
      )}
      {error && <div className="text-red-600">{error}</div>}
      {!data && !error && <div className="text-muted-foreground">Loading…</div>}
      {data && rows.length === 0 && <div className="rounded-md border p-8 text-center text-muted-foreground">No {filter} requests.</div>}
      <div className="space-y-4">
        {rows.map((r) => (
          <RequestRow key={r.id + r.status + (r.tier ?? "") + r.entitledOperations.join() + r.docs.join()} r={r} onChange={load} />
        ))}
      </div>
      {data && (
        <p className="mt-6 text-xs text-muted-foreground">Registry backend: {data.registry}</p>
      )}
    </div>
  );
}
