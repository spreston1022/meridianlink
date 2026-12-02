/**
 * Sandbox lenders (R4, R9; journey stage 5; Phase III).
 *
 * Partners request a sandbox lender per integration type and track it here.
 * MeridianLink approves each request on the Approvals page; approval creates
 * the lender from the integration type's template (with seeded data) and
 * issues an API key scoped to that lender. Requires onboarding first.
 */
import { useEffect, useState } from "react";
import { Button, Head, Link } from "zudoku/components";
import { useAuth } from "zudoku/hooks";
import { Membership, refreshPartner, usePartner, usePortalApi } from "./partner-context";
import { isOnboarded, readProfile } from "./partner-profile";
import { categoryOps, Field, fmt, inputCls, OP_LABELS, OpPicker, Panel, Pill, statusTone } from "./ui";

export function LenderCard({ m, template }: { m: Membership; template?: string }) {
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {m.lenderId ?? "Sandbox lender"} <span className="text-sm font-normal text-muted-foreground">· {m.categoryName}</span>
        </span>
      }
      right={<Pill tone={statusTone(m.status)}>{m.status}</Pill>}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
        <div><dt className="text-muted-foreground">Integration</dt><dd>{m.partnerName}</dd></div>
        <div><dt className="text-muted-foreground">Template</dt><dd>{template ?? "-"}</dd></div>
        <div><dt className="text-muted-foreground">Tier</dt><dd>{m.tier ?? "-"}</dd></div>
        <div><dt className="text-muted-foreground">UI access</dt><dd><Pill tone={statusTone(m.uiAccess)}>{m.uiAccess}</Pill></dd></div>
      </dl>
      {m.status === "approved" && (
        <div className="mt-4 space-y-2 text-sm">
          <div className="text-muted-foreground">APIs enabled on this lender (everything else is blocked at the gateway):</div>
          <div className="flex flex-wrap gap-2">
            {m.entitledOperations.map((o) => (
              <Pill key={o} tone="blue">{OP_LABELS[o] ?? o}</Pill>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild><Link to="/settings/api-keys">View API key</Link></Button>
            <Button variant="outline" asChild><Link to="/reference">My APIs</Link></Button>
            <Button variant="outline" asChild><Link to="/calls">My API calls</Link></Button>
          </div>
        </div>
      )}
      {m.status === "pending" && (
        <p className="mt-3 text-sm text-muted-foreground">
          Requested {fmt(m.requestedAt)}. MeridianLink reviews it, then creates your lender from the {m.categoryName} template and
          issues an API key scoped to it.
        </p>
      )}
      {m.history && m.history.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Activity ({m.history.length})</summary>
          <ul className="mt-2 space-y-1">
            {[...m.history].reverse().map((h, i) => (
              <li key={i} className="font-mono text-xs">
                {fmt(h.at)} · {h.actor} · <b>{h.action}</b> {h.detail && `· ${h.detail}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

export function SandboxLendersPage() {
  const auth = useAuth();
  const api = usePortalApi();
  const { me } = usePartner();
  const memberships = me?.memberships ?? [];
  const categories = me?.categories ?? [];
  const templateFor = (id: string) => categories.find((c) => c.id === id)?.sandboxTemplate;

  const [profile, setProfile] = useState(readProfile);
  useEffect(() => setProfile(readProfile()), []);
  const ready = isOnboarded(profile, memberships.length > 0);

  const [form, setForm] = useState({
    category: "auto-lead-gen",
    apis: categoryOps("auto-lead-gen"),
    lenderName: "",
    whitelistUrls: "",
    uiAccess: false,
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);

  if (!auth.isAuthenticated) return null;

  // Company and business case come from onboarding, or from the most recent request.
  const latest = memberships[0];
  const partnerName = profile.partnerName || latest?.partnerName || "";
  const businessCase = profile.businessCase || latest?.businessCase || "";
  const category = categories.find((c) => c.id === form.category);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    setSubmitted(null);
    try {
      await api("/portal/access-requests", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          partnerName,
          businessCase,
          ndaAccepted: true,
          trainingCompleted: true,
          whitelistUrls: form.whitelistUrls.split(/[\s,]+/).filter(Boolean),
        }),
      });
      await refreshPartner(api);
      setSubmitted(category?.name ?? form.category);
      set({ lenderName: "", whitelistUrls: "", uiAccess: false });
      document.getElementById("your-lenders")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl py-10">
      <Head>
        <title>Sandbox lenders</title>
      </Head>
      <h1 className="mb-1 text-3xl">Sandbox lenders</h1>
      <p className="mb-8 max-w-3xl text-muted-foreground">
        A sandbox lender is a test lender in MeridianLink, created from a template for your integration type and preloaded with
        sample applications. Request one per integration; MeridianLink approves each request and issues an API key that only works
        on that lender.
      </p>

      {!ready ? (
        <Panel title="Finish onboarding first">
          <p className="text-sm text-muted-foreground">
            Sign the NDA, describe your business case and complete the technical training before requesting a sandbox lender.
          </p>
          <div className="mt-4">
            <Button asChild><Link to="/onboarding">Go to onboarding</Link></Button>
          </div>
        </Panel>
      ) : (
        <div className="space-y-10">
          <section className="space-y-4">
            <h2 id="your-lenders" className="scroll-mt-24 text-xl font-medium">Your sandbox lenders</h2>
            {submitted && (
              <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                Requested a <b>{submitted}</b> sandbox lender. It's listed below as pending until MeridianLink approves it.
              </div>
            )}
            {memberships.length === 0 ? (
              <div className="rounded-md border p-6 text-center text-sm text-muted-foreground">No sandbox lenders yet. Request your first one below.</div>
            ) : (
              memberships.map((m) => <LenderCard key={m.id} m={m} template={templateFor(m.category)} />)
            )}
          </section>

          <section>
            <Panel title="Request a sandbox lender" right={<span className="text-xs text-muted-foreground">for {partnerName}</span>}>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Integration type" hint="Decides the lender template and its sample data.">
                  <select
                    id="sbx-category"
                    className={inputCls}
                    value={form.category}
                    onChange={(e) => set({ category: e.target.value, apis: categoryOps(e.target.value) })}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </Field>
                <div className="rounded-md border bg-muted/40 p-3 text-sm">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">You'll get</div>
                  <div className="mt-1 font-medium">{category?.sandboxTemplate ?? "Generic consumer sandbox"}</div>
                  <div className="text-muted-foreground">Loan types: {category?.loanTypes.join(", ")}</div>
                </div>
                <Field label="Preferred lender name (optional)">
                  <input id="sbx-lender-name" className={inputCls} value={form.lenderName} onChange={(e) => set({ lenderName: e.target.value })} placeholder={`${partnerName || "Acme"} Sandbox CU`} />
                </Field>
                <Field label="Whitelisting URLs (optional)" hint="Callback / origin URLs, comma or newline separated">
                  <textarea id="sbx-whitelist" className={inputCls} rows={2} value={form.whitelistUrls} onChange={(e) => set({ whitelistUrls: e.target.value })} placeholder="https://api.acme-leads.example/callbacks" />
                </Field>
              </div>
              <div className="mt-4">
                <div className="mb-1 text-sm font-medium">MeridianLink APIs needed</div>
                <div className="mb-2 text-xs text-muted-foreground">Pick only what you need. MeridianLink approves each API individually.</div>
                <OpPicker value={form.apis} onChange={(apis) => set({ apis })} />
              </div>
              <label className="mt-4 flex items-center gap-2 text-sm">
                <input id="sbx-ui" type="checkbox" checked={form.uiAccess} onChange={(e) => set({ uiAccess: e.target.checked })} />
                Also request lender UI access (limited to this sandbox lender)
              </label>
              {error && <div className="mt-3 text-sm text-red-600">{error}</div>}
              <div className="mt-4">
                <Button disabled={submitting || form.apis.length === 0} onClick={submit}>
                  {submitting ? "Submitting…" : "Request sandbox lender"}
                </Button>
              </div>
            </Panel>
          </section>
        </div>
      )}
    </div>
  );
}
