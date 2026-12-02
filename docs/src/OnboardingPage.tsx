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
import { isTrainingComplete, TrainingChecklist } from "./TrainingComplete";
import { Membership, previewPartnerId, refreshPartner, usePartner, usePortalApi } from "./partner-context";
import { Field, fmt, inputCls, Panel, Pill, statusTone, OP_LABELS, categoryOps, OpPicker } from "./ui";

/** Same naming rule the gateway uses when it provisions the lender. */
const lenderIdFor = (company: string) =>
  `LND-${(company.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10) || "COMPANY")}-····-SBX`;

const Step = ({ n, title, done, active, children }: { n: number; title: string; done: boolean; active?: boolean; children?: React.ReactNode }) => (
  <li className="flex gap-4">
    <div
      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
        done
          ? "bg-emerald-600 text-white"
          : active
            ? "bg-primary text-primary-foreground"
            : "border-2 border-muted-foreground/30 text-muted-foreground"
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
        <div><dt className="text-muted-foreground">Lender UI access</dt><dd><Pill tone={statusTone(m.uiAccess)}>{m.uiAccess}</Pill></dd></div>
      </dl>
      {m.status === "approved" && (
        <div className="mt-4 space-y-2 text-sm">
          <div className="text-muted-foreground">Endpoints you're entitled to (everything else is blocked at the gateway):</div>
          <div className="flex flex-wrap gap-2">
            {m.entitledOperations.map((o) => (
              <Pill key={o} tone="blue">{OP_LABELS[o] ?? o}</Pill>
            ))}
          </div>
          {m.uiAccess === "approved" && (
            <div className="mt-2 rounded-md border bg-muted/40 p-3">
              <div className="font-medium">Lender UI access</div>
              <p className="text-muted-foreground">
                Sign in to MeridianLink's lender screens for <b>{m.lenderId}</b> only, with your portal login. Granted through the
                identity provider: your user is in group <code>{m.uiGroup}</code>.
              </p>
              <Button className="mt-2" variant="outline" disabled title="Single sign-on to MeridianLink's lender UI (production)">
                Open lender UI · SSO in production
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild><Link to="/settings/api-keys">View API key</Link></Button>
            <Button variant="outline" asChild><Link to="/reference">My APIs</Link></Button>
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
  const { me, effective, previewId } = usePartner();
  // Staff previewing an approved partner see that partner's access, not their own.
  const previewing = previewPartnerId(previewId);
  const [previewMemberships, setPreviewMemberships] = useState<Membership[] | null>(null);
  useEffect(() => {
    setPreviewMemberships(null);
    if (!previewing || previewing === "sample") return;
    api<{ requests: Membership[] }>("/portal/access-requests")
      .then((r) => setPreviewMemberships(r.requests.filter((m) => m.id === previewing)))
      .catch(() => setPreviewMemberships([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing]);

  const [training, setTraining] = useState(false);
  useEffect(() => {
    // Re-check when the partner comes back from a training module.
    const update = () => setTraining(isTrainingComplete());
    update();
    window.addEventListener("focus", update);
    window.addEventListener("ml-training-progress", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("ml-training-progress", update);
    };
  }, []);

  const [nda, setNda] = useState(false);
  const [signer, setSigner] = useState("");
  const [form, setForm] = useState({
    partnerName: "",
    category: "auto-lead-gen",
    lenderName: "",
    businessCase: "",
    whitelistUrls: "",
    uiAccess: false,
    apis: categoryOps("auto-lead-gen"),
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);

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

  const memberships = previewing ? (previewing === "sample" ? [] : previewMemberships ?? []) : me?.memberships ?? [];
  const businessCaseDone = form.businessCase.trim().length > 0 && form.partnerName.trim().length > 0 && form.apis.length > 0;
  const ready = nda && signer.trim().length > 0 && businessCaseDone && training;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    setSubmitted(null);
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
      setSubmitted(form.partnerName);
      set({ partnerName: "", lenderName: "", businessCase: "", whitelistUrls: "", uiAccess: false });
      document.getElementById("your-access")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
          You're previewing as <b>{effective.previewing.partnerName}</b>. This page shows that partner's access
          {previewing === "sample" ? " (sample personas have no requests on file)" : ""}. Submitting is turned off while previewing.
        </div>
      )}

      {memberships.length > 0 && (
        <div className="mb-10 space-y-4">
          <h2 id="your-access" className="scroll-mt-24 text-xl font-semibold">Your access</h2>
          {submitted && (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
              Request for <b>{submitted}</b> submitted. MeridianLink will review it; it's listed below as pending.
            </div>
          )}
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
            <div>
            <Field label="Integration category" hint="Sets your loan types and sandbox template, and suggests a starting set of APIs below.">
              <select
                className={inputCls}
                value={form.category}
                onChange={(e) => set({ category: e.target.value, apis: categoryOps(e.target.value) })}
              >
                {(me?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id} title={c.description}>{c.name}</option>
                ))}
              </select>
            </Field>
            {/* Outside the <label> so clicks in the help don't focus the select. */}
            <CategoryHelp categories={me?.categories ?? []} selected={form.category} onPick={(id) => set({ category: id, apis: categoryOps(id) })} />
            </div>
            <Field label="Business case" hint="Who it's for, pilot clients, expected volume">
              <textarea className={inputCls} rows={3} value={form.businessCase} onChange={(e) => set({ businessCase: e.target.value })} />
            </Field>
            <Field label="Whitelisting URLs" hint="Callback / origin URLs (comma or newline separated)">
              <textarea className={inputCls} rows={3} value={form.whitelistUrls} onChange={(e) => set({ whitelistUrls: e.target.value })} placeholder="https://api.acme-leads.example/callbacks" />
            </Field>
          </div>
          <div className="mt-4">
            <div className="mb-1 text-sm font-medium">MeridianLink APIs needed</div>
            <div className="mb-2 text-xs text-muted-foreground">Pick only what you need. MeridianLink approves each API individually.</div>
            <OpPicker value={form.apis} onChange={(apis) => set({ apis })} />
          </div>
        </Step>

        <Step n={4} title="Technical training" done={training}>
          {training ? (
            "Completed."
          ) : (
            <div className="space-y-2">
              <div>
                Read each <Link className="underline" to="/training/marketplace-apis">training module</Link> to the end, then click{" "}
                <b>Mark training complete</b> at the end of Module 3. You can't submit until it's done.
              </div>
              <TrainingChecklist />
            </div>
          )}
        </Step>

        <Step n={5} title="Submit for MeridianLink approval" done={!!submitted} active={ready && !submitted}>
          <div className="space-y-3">
            <div className="divide-y rounded-md border">
              <div className="flex flex-wrap items-start justify-between gap-3 p-3">
                <div>
                  <div className="font-medium">Sandbox lender</div>
                  <div className="font-mono">{lenderIdFor(form.partnerName)}</div>
                  <div className="text-muted-foreground">
                    The last part is a unique code assigned on approval. Created from the{" "}
                    <b>{me?.categories.find((c) => c.id === form.category)?.sandboxTemplate ?? "integration type's"}</b> template.
                  </div>
                </div>
                <div className="text-right">
                  <Pill tone="green">Included</Pill>
                  <div className="mt-1 max-w-56 text-xs text-muted-foreground">Your API key works on this lender.</div>
                </div>
              </div>
              <fieldset className="flex flex-wrap items-start justify-between gap-3 p-3">
                <div>
                  <legend className="font-medium">Lender UI access</legend>
                  <div className="text-muted-foreground">
                    A single sign-on login to MeridianLink's lender screens, for this lender only.
                  </div>
                </div>
                <div className="flex gap-4">
                  <label className="flex items-center gap-1">
                    <input type="radio" name="ui-access" checked={form.uiAccess} onChange={() => set({ uiAccess: true })} /> Yes
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="radio" name="ui-access" checked={!form.uiAccess} onChange={() => set({ uiAccess: false })} /> No
                  </label>
                </div>
              </fieldset>
            </div>
            {error && <div className="text-sm text-red-600">{error}</div>}
            <Button disabled={!ready || submitting || !!previewing} onClick={submit}>
              {submitting ? "Submitting…" : "Submit for MeridianLink approval"}
            </Button>
            {submitted && (
              <div className="text-sm text-emerald-700 dark:text-emerald-300">
                ✓ Request for <b>{submitted}</b> submitted. See <a className="underline" href="#your-access">Your access</a> above. Fill in the form again only to request another integration.
              </div>
            )}
            {!ready && !submitted && <div className="text-xs text-muted-foreground">Complete steps 2–4 first.</div>}
          </div>
        </Step>
      </ol>
    </div>
  );
}

/**
 * "Which category am I?" guidance next to the category picker. Partners often
 * don't know MeridianLink's category names, so each one is explained in terms
 * of what the partner's product does. Content is plain config: MeridianLink
 * can reword it or add categories without code changes elsewhere.
 */
const CATEGORY_GUIDE: Record<string, { pickIf: string; examples: string }> = {
  "auto-lead-gen": {
    pickIf: "You send vehicle loan applications or leads to lenders, or check their decision status.",
    examples: "Dealer platforms, car-buying marketplaces, lead aggregators.",
  },
  "real-estate-settlement": {
    pickIf: "You handle title, closing or settlement once a home equity or mortgage loan is approved.",
    examples: "Title companies, settlement agents, closing and appraisal management platforms.",
  },
  "auto-insurance-protection": {
    pickIf: "You sell or price products attached to a vehicle loan rather than the loan itself.",
    examples: "GAP insurance, vehicle service contracts, credit life and disability insurance.",
  },
};

function CategoryHelp({
  categories,
  selected,
  onPick,
}: {
  categories: { id: string; name: string; description?: string; loanTypes: readonly string[] }[];
  selected: string;
  onPick: (id: string) => void;
}) {
  const current = categories.find((c) => c.id === selected);
  const guide = CATEGORY_GUIDE[selected];
  return (
    <div className="mt-2 space-y-2 text-xs">
      {current && (
        <div className="rounded-md bg-muted/50 p-2 text-muted-foreground">
          <b className="text-foreground">{current.name}:</b> {guide?.pickIf ?? current.description}
          {guide && <div className="mt-1">e.g. {guide.examples}</div>}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-primary">Not sure which category fits?</summary>
        <ul className="mt-2 space-y-2">
          {categories.map((c) => (
            <li key={c.id} className="rounded-md border p-2">
              <div className="flex items-center justify-between gap-2">
                <b>{c.name}</b>
                {c.id !== selected && (
                  <button type="button" className="text-primary underline" onClick={() => onPick(c.id)}>
                    Choose
                  </button>
                )}
              </div>
              <div className="text-muted-foreground">{CATEGORY_GUIDE[c.id]?.pickIf ?? c.description}</div>
              {CATEGORY_GUIDE[c.id] && <div className="text-muted-foreground">e.g. {CATEGORY_GUIDE[c.id].examples}</div>}
            </li>
          ))}
          <li className="text-muted-foreground">
            Still unsure? Pick the closest one and explain in your business case. MeridianLink can change the category when it
            reviews your request.
          </li>
        </ul>
      </details>
    </div>
  );
}
