/** Landing page: the partner journey, with the signed-in partner's progress. */
import { Button, Head, Link } from "zudoku/components";
import { useAuth } from "zudoku/hooks";
import { usePartner } from "./partner-context";

const STAGES = [
  { title: "Pre-agreement demo", body: "Share a lightweight demo. MeridianLink assesses strategic fit." },
  { title: "Exploration readiness", body: "NDA, business case, feasibility and pilot viability." },
  { title: "Technical training", body: "Modules on the Marketplace APIs, implementation process and integration patterns.", to: "/training/marketplace-apis" },
  { title: "API documentation", body: "Category-filtered reference generated from the service XSD, with try-it, code samples and Postman.", to: "/api" },
  { title: "Environment setup", body: "Request a sandbox lender. MeridianLink approves, then a lender is provisioned from your category template.", to: "/onboarding" },
  { title: "Validation & signoff", body: "Test in the sandbox with schema validation, deprecation warnings and request logs. MeridianLink signs off.", to: "/validation/request-viewer" },
  { title: "Pilot & GA", body: "Pilot clients test after signoff, followed by production onboarding." },
];

export function HomePage() {
  const auth = useAuth();
  const { me, effective } = usePartner();
  const m = me?.memberships[0];

  // Rough mapping of a partner's record to the journey stage they're at.
  const stage = !auth.isAuthenticated
    ? -1
    : !m
      ? 1
      : m.status === "pending"
        ? 4
        : m.status === "approved"
          ? m.tier === "production"
            ? 6
            : 5
          : 1;

  return (
    <div className="mx-auto max-w-5xl py-12">
      <Head><title>MeridianLink Partner Portal</title></Head>
      <div className="mb-10">
        <div className="mb-2 text-sm font-semibold uppercase tracking-wider text-primary">Consumer Partner Portal &amp; Sandbox</div>
        <h1 className="mb-3 text-4xl font-bold">Build, test and certify your MeridianLink integration</h1>
        <p className="max-w-3xl text-lg text-muted-foreground">
          Self-service onboarding, category-scoped documentation and a lender sandbox, with MeridianLink approving every gate.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {!auth.isAuthenticated ? (
            <>
              <Button onClick={() => auth.signup()}>Become a partner</Button>
              <Button variant="outline" onClick={() => auth.login()}>Sign in</Button>
            </>
          ) : effective.isAdmin ? (
            <>
              <Button asChild><Link to="/admin/approvals">Review access requests</Link></Button>
              <Button variant="outline" asChild><Link to="/api-all">Full API catalog</Link></Button>
            </>
          ) : (
            <>
              <Button asChild><Link to="/onboarding">{m ? "View my access" : "Start onboarding"}</Link></Button>
              {effective.categories[0] && (
                <Button variant="outline" asChild><Link to={`/api-${effective.categories[0]}`}>My API reference</Link></Button>
              )}
            </>
          )}
        </div>
      </div>

      <h2 className="mb-4 text-xl font-semibold">Partner journey</h2>
      <ol className="grid gap-3 md:grid-cols-2">
        {STAGES.map((s, i) => {
          const done = i < stage;
          const current = i === stage;
          return (
            <li
              key={s.title}
              className={`rounded-lg border p-4 ${current ? "border-primary ring-2 ring-primary/30" : ""} ${done ? "opacity-70" : ""}`}
            >
              <div className="mb-1 flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                    done ? "bg-emerald-600 text-white" : current ? "bg-primary text-primary-foreground" : "bg-muted"
                  }`}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="font-medium">{s.title}</span>
                {current && <span className="ml-auto text-xs font-semibold text-primary">You are here</span>}
              </div>
              <p className="text-sm text-muted-foreground">{s.body}</p>
              {s.to && auth.isAuthenticated && (
                <Link className="mt-2 inline-block text-sm text-primary underline" to={s.to === "/api" && effective.categories[0] ? `/api-${effective.categories[0]}` : s.to}>
                  Open →
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-6 text-sm text-muted-foreground">
        MeridianLink approves each gate. Partners do not reach production without validation and signoff.
      </p>
    </div>
  );
}
