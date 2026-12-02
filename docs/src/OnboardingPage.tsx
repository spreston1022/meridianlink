/**
 * Partner onboarding (R1; journey stages 2–3).
 *
 * One-time readiness steps for a partner company: account, NDA, company and
 * business case, technical training. Once done, partners request sandbox
 * lenders on the Sandbox lenders page (R4), which MeridianLink approves.
 */
import { useEffect, useState } from "react";
import { Button, Head, Link } from "zudoku/components";
import { useAuth } from "zudoku/hooks";
import { isTrainingComplete } from "./TrainingComplete";
import { usePartner } from "./partner-context";
import { isOnboarded, profileDone, readProfile, saveProfile, type PartnerProfile } from "./partner-profile";
import { Field, inputCls, Panel } from "./ui";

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

export function OnboardingPage() {
  const auth = useAuth();
  const { me } = usePartner();
  const [training, setTraining] = useState(false);
  const [profile, setProfile] = useState<PartnerProfile>(readProfile);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setTraining(isTrainingComplete());
    setProfile(readProfile());
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) saveProfile(profile);
  }, [loaded, profile]);

  const set = (patch: Partial<PartnerProfile>) => setProfile((p) => ({ ...p, ...patch }));

  if (!auth.isAuthenticated) {
    return (
      <div className="mx-auto max-w-3xl py-12">
        <Head><title>Partner onboarding</title></Head>
        <h1 className="mb-3 text-3xl">Partner onboarding</h1>
        <p className="mb-6 text-muted-foreground">Create a partner account to start onboarding.</p>
        <div className="flex gap-3">
          <Button onClick={() => auth.signup()}>Create account</Button>
          <Button variant="outline" onClick={() => auth.login()}>Sign in</Button>
        </div>
      </div>
    );
  }

  const hasRequests = (me?.memberships ?? []).length > 0;
  const ndaDone = profile.nda && profile.signer.trim().length > 0;
  const companyDone = profile.partnerName.trim().length > 0 && profile.businessCase.trim().length > 0;
  const ready = isOnboarded(profile, hasRequests);

  return (
    <div className="mx-auto max-w-4xl py-10">
      <Head><title>Partner onboarding</title></Head>
      <h1 className="mb-1 text-3xl">Partner onboarding</h1>
      <p className="mb-8 max-w-3xl text-muted-foreground">
        A one-time set of steps before you can request a sandbox lender. MeridianLink approves every gate, and partners never
        reach production without validation and signoff.
      </p>

      {ready && (
        <Panel title="You're ready to request a sandbox lender">
          <p className="text-sm text-muted-foreground">
            {hasRequests
              ? "You've already requested sandbox lenders. Manage them or request another on the Sandbox lenders page."
              : "Onboarding is complete. Request a sandbox lender for your integration type; MeridianLink approves it and issues your API key."}
          </p>
          <div className="mt-4">
            <Button asChild><Link to="/sandbox">Go to sandbox lenders</Link></Button>
          </div>
        </Panel>
      )}

      <ol className="mt-8">
        <Step n={1} title="Account created" done>
          Signed in as <b>{me?.identity.email ?? "…"}</b>
        </Step>

        <Step n={2} title="Mutual NDA" done={ndaDone}>
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-muted-foreground">
              Partner agrees to keep MeridianLink API documentation, sandbox data and roadmap information confidential… <i>(full NDA text)</i>
            </p>
            <label className="flex items-center gap-2">
              <input id="nda" type="checkbox" checked={profile.nda} onChange={(e) => set({ nda: e.target.checked })} />
              I have read and accept the NDA on behalf of my company
            </label>
            <input id="nda-signer" className={inputCls + " md:w-80"} value={profile.signer} onChange={(e) => set({ signer: e.target.value })} placeholder="Full name (signature)" />
          </div>
        </Step>

        <Step n={3} title="Company and business case" done={companyDone}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Company name">
              <input id="company" className={inputCls} value={profile.partnerName} onChange={(e) => set({ partnerName: e.target.value })} placeholder="Acme Auto Leads" />
            </Field>
            <Field label="Business case" hint="Who it's for, pilot clients, expected volume">
              <textarea id="business-case" className={inputCls} rows={3} value={profile.businessCase} onChange={(e) => set({ businessCase: e.target.value })} />
            </Field>
          </div>
        </Step>

        <Step n={4} title="Technical training" done={training}>
          {training ? (
            "Completed."
          ) : (
            <>
              Complete the <Link className="underline" to="/training/marketplace-apis">training modules</Link>, then mark them complete.
            </>
          )}
        </Step>

        <Step n={5} title="Request a sandbox lender" done={hasRequests}>
          {profileDone(profile) && training ? (
            <Link className="underline" to="/sandbox">Continue to Sandbox lenders →</Link>
          ) : (
            <span className="text-muted-foreground">Unlocks once steps 2–4 are complete.</span>
          )}
        </Step>
      </ol>
    </div>
  );
}
