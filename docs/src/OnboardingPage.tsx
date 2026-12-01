/**
 * Partner onboarding (R1) + sandbox lender / API / UI access request (R4, R8, R9).
 *
 * Guided steps: account → NDA → business case → training → access request.
 * The request goes to MeridianLink for approval; nothing is provisioned and no
 * API key exists until a MeridianLink admin approves it.
 */
import { useEffect, useState } from "react";
import { Button, Head, Link } from "zudoku/components";
import { useAuth } from "zudoku/hooks";
import { isTrainingComplete } from "./TrainingComplete";
import { Membership, refreshPartner, usePartner, usePortalApi } from "./partner-context";
import { Field, fmt, inputCls, Panel, Pill, statusTone } from "./ui";

const OP_LABELS: Record<string, string> = {
  submitVehicleApplication: "Submit vehicle loan application",
  getApplicationStatus: "Get application status",
  getCollateral: "Get collateral details",
  addProtectionProducts: "Add protection products",
  submitSettlement: "Submit settlement details",
  getCreditDecision: "Get credit decision",
};

const CATEGORY_OPS: Record<string, string[]> = {
  "auto-lead-gen": ["submitVehicleApplication", "getApplicationStatus"],
  "real-estate-settlement": ["getApplicationStatus", "getCollateral", "submitSettlement"],
  "auto-insurance-protection": ["getApplicationStatus", "getCollateral", "addProtectionProducts"],
};

const Step = ({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) => (
  <li className="flex gap-4">
    <div
      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
        done ? "bg-emerald-600 text-white" : "border-2 border-muted-foreground/30 text-muted-foreground"
      }`}
    >
      {done ? "✓" : n}
    </div>
    <div className="flex-1 pb-6">
      <div className="font-medium">{title}</div>
      {children && <div className="mt-2 text-sm">{children}</div>}
    </div>
  </li>
);

function MembershipCard({ m }: { m: Membership }) {
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          {m.partnerName} · {m.categoryName}
        </span>
      }
      right={<Pill tone={statusTone(m.status)}>{m.status}</Pill>}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
        <div><dt className="text-muted-foreground">Tier</dt><dd>{m.tier ?? "-"}</dd></div>
        <div><dt className="text-muted-foreground">Sandbox lender</dt><dd>{m.lenderId ?? "assigned on approval"}</dd></div>
        <div><dt className="text-muted-foreground">Loan types</dt><dd>{m.loanTypes.join(", ")}</dd></div>
        <div><dt className="text-muted-foreground">UI access</dt><dd><Pill tone={statusTone(m.uiAccess)}>{m.uiAccess}</Pill></dd></div>
      </dl>
      {m.status === "approved" && (
        <div className="mt-4 space-y-2 text-sm">
          <div className="text-muted-foreground">Endpoints you're entitled to (everything else is blocked at the gateway):</div>
          <div className="flex flex-wrap gap-2">
            {m.entitledOperations.map((o) => (
              <Pill key={o} tone="blue">{OP_LABELS[o] ?? o}</Pill>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild><Link to="/settings/api-keys">View API key</Link></Button>
            <Button variant="outline" asChild><Link to={`/api-${m.category}`}>API reference &amp; try-it</Link></Button>
            <Button variant="outline" asChild>
              <a href={`/postman/${m.category}.postman_collection.json`} download>Download Postman collection</a>
            </Button>
          </div>
        </div>
      )}
      {m.status === "pending" && (
        <p className="mt-3 text-sm text-muted-foreground">
          Submitted {fmt(m.requestedAt)}. MeridianLink reviews requests and provisions a sandbox lender from the{" "}
          {m.categoryName} template. You'll get an API key scoped to that lender once approved.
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

const DRAFT_KEY = "ml-onboarding-draft";

export function OnboardingPage() {
  const auth = useAuth();
  const api = usePortalApi();
  const { me, effective } = usePartner();

  const [training, setTraining] = useState(false);
  useEffect(() => setTraining(isTrainingComplete()), []);

  const [nda, setNda] = useState(false);
  const [signer, setSigner] = useState("");
  const [form, setForm] = useState({
    partnerName: "",
    category: "auto-lead-gen",
    lenderName: "",
    businessCase: "",
    whitelistUrls: "",
    uiAccess: false,
    apis: CATEGORY_OPS["auto-lead-gen"],
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the draft in this browser so leaving for training doesn't wipe it.
  const [draftLoaded, setDraftLoaded] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");
      if (saved) {
        setNda(!!saved.nda);
        setSigner(saved.signer ?? "");
        setForm((f) => ({ ...f, ...saved.form }));
      }
    } catch {
      /* ignore unreadable draft */
    }
    setDraftLoaded(true);
  }, []);
  useEffect(() => {
    if (!draftLoaded) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ nda, signer, form }));
    } catch {
      /* storage unavailable */
    }
  }, [draftLoaded, nda, signer, form]);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  if (!auth.isAuthenticated) {
    return (
      <div className="mx-auto max-w-3xl py-12">
        <Head><title>Partner onboarding</title></Head>
        <h1 className="mb-3 text-3xl font-bold">Partner onboarding</h1>
        <p className="mb-6 text-muted-foreground">Create a partner account to start onboarding.</p>
        <div className="flex gap-3">
          <Button onClick={() => auth.signup()}>Create account</Button>
          <Button variant="outline" onClick={() => auth.login()}>Sign in</Button>
        </div>
      </div>
    );
  }

  const memberships = me?.memberships ?? [];
  const businessCaseDone = form.businessCase.trim().length > 0 && form.partnerName.trim().length > 0;
  const ready = nda && signer.trim().length > 0 && businessCaseDone && training;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await api("/portal/access-requests", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          ndaAccepted: nda,
          trainingCompleted: training,
          whitelistUrls: form.whitelistUrls.split(/[\s,]+/).filter(Boolean),
        }),
      });
      await refreshPartner(api);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      setNda(false);
      setSigner("");
      set({ partnerName: "", lenderName: "", businessCase: "", whitelistUrls: "", uiAccess: false });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl py-10">
      <Head><title>Partner onboarding</title></Head>
      <h1 className="mb-1 text-3xl font-bold">Partner onboarding</h1>
      <p className="mb-8 text-muted-foreground">
        Complete each step to request a sandbox lender. MeridianLink approves every gate, and partners never reach production without validation and signoff.
      </p>

      {effective.previewing && (
        <div className="mb-6 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
          You're previewing as <b>{effective.previewing.partnerName}</b>. Docs and navigation reflect that partner. This page shows your own requests.
        </div>
      )}

      {memberships.length > 0 && (
        <div className="mb-10 space-y-4">
          <h2 className="text-xl font-semibold">Your access</h2>
          {memberships.map((m) => <MembershipCard key={m.id} m={m} />)}
        </div>
      )}

      <h2 className="mb-4 text-xl font-semibold">{memberships.length ? "Request another integration" : "Get started"}</h2>
      <ol>
        <Step n={1} title="Account created" done>
          Signed in as <b>{me?.identity.email ?? auth.profile?.email}</b>
        </Step>

        <Step n={2} title="Mutual NDA" done={nda && signer.trim().length > 0}>
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-muted-foreground">
              Partner agrees to keep MeridianLink API documentation, sandbox data and roadmap information confidential… <i>(full NDA text)</i>
            </p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={nda} onChange={(e) => setNda(e.target.checked)} />
              I have read and accept the NDA on behalf of my company
            </label>
            <input className={inputCls + " w-full md:w-80"} placeholder="Full name (signature)" value={signer} onChange={(e) => setSigner(e.target.value)} />
          </div>
        </Step>

        <Step n={3} title="Business case & integration details" done={businessCaseDone}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Company name">
              <input className={inputCls} value={form.partnerName} onChange={(e) => set({ partnerName: e.target.value })} placeholder="Acme Auto Leads" />
            </Field>
            <Field label="Integration category" hint="Determines which APIs and docs you get. Each partner is scoped to its category.">
              <select
                className={inputCls}
                value={form.category}
                onChange={(e) => set({ category: e.target.value, apis: CATEGORY_OPS[e.target.value] })}
              >
                {(me?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Business case" hint="Who it's for, pilot clients, expected volume">
              <textarea className={inputCls} rows={3} value={form.businessCase} onChange={(e) => set({ businessCase: e.target.value })} />
            </Field>
            <Field label="Whitelisting URLs" hint="Callback / origin URLs (comma or newline separated)">
              <textarea className={inputCls} rows={3} value={form.whitelistUrls} onChange={(e) => set({ whitelistUrls: e.target.value })} placeholder="https://api.acme-leads.example/callbacks" />
            </Field>
          </div>
          <div className="mt-4">
            <div className="mb-1 text-sm font-medium">MeridianLink APIs needed</div>
            <div className="flex flex-wrap gap-2">
              {CATEGORY_OPS[form.category].map((o) => (
                <label key={o} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                  <input
                    type="checkbox"
                    checked={form.apis.includes(o)}
                    onChange={(e) => set({ apis: e.target.checked ? [...form.apis, o] : form.apis.filter((x) => x !== o) })}
                  />
                  {OP_LABELS[o]}
                </label>
              ))}
            </div>
          </div>
        </Step>

        <Step n={4} title="Technical training" done={training}>
          {training ? (
            "Completed."
          ) : (
            <span>
              Complete the <Link className="underline" to="/training/marketplace-apis">training modules</Link>, then mark them complete.
            </span>
          )}
        </Step>

        <Step n={5} title="Request sandbox lender" done={false}>
          <div className="space-y-3">
            <Field label="Preferred sandbox lender name (optional)">
              <input className={inputCls + " md:w-80"} value={form.lenderName} onChange={(e) => set({ lenderName: e.target.value })} placeholder="Acme Sandbox CU" />
            </Field>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.uiAccess} onChange={(e) => set({ uiAccess: e.target.checked })} />
              Also request lender UI access (limited to your own sandbox lender)
            </label>
            {error && <div className="text-sm text-red-600">{error}</div>}
            <Button disabled={!ready || submitting} onClick={submit}>
              {submitting ? "Submitting…" : "Submit for MeridianLink approval"}
            </Button>
            {!ready && <div className="text-xs text-muted-foreground">Complete steps 2–4 first.</div>}
          </div>
        </Step>
      </ol>
    </div>
  );
}
