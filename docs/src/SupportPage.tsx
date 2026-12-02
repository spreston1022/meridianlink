/**
 * Support: partners open tickets and see their own, without leaving the
 * portal. The gateway files them in MeridianLink's ticketing system (Notion in
 * this demo; Jira or a Salesforce case in production) and stamps each one with
 * the partner's integration ID, so partners only ever see their own tickets.
 */
import { useEffect, useState } from "react";
import { Button, Head, Spinner } from "zudoku/components";
import { findPersona, previewHeaders, usePartner, usePortalApi } from "./partner-context";
import { Pill } from "./ui";

type Ticket = {
  id: string;
  number: string;
  subject: string;
  partnerId: string;
  partner: string;
  severity: string;
  status: string;
  description: string;
  createdAt: string;
  url: string;
};
type Integration = { id: string; partnerName: string; lenderId?: string };

type Tone = "neutral" | "green" | "amber" | "red";
const severityTone = (s: string): Tone => (s === "High" ? "red" : s === "Medium" ? "amber" : "neutral");
const statusTone = (s: string): Tone => (/done|closed|resolved/i.test(s) ? "green" : /progress/i.test(s) ? "amber" : "neutral");

export function SupportPage() {
  const api = usePortalApi();
  const { me, previewId } = usePartner();
  const persona = findPersona(previewId);
  const isStaffView = !!me?.identity.isAdmin && !previewId;
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ partnerId: "", subject: "", severity: "Medium", description: "" });
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Ticket | null>(null);

  const load = async () => {
    try {
      const r = await api<{ tickets: Ticket[]; integrations: Integration[] }>("/portal/tickets", {
        headers: previewHeaders(persona),
      });
      setTickets(r.tickets);
      setIntegrations(r.integrations);
      setForm((f) => ({ ...f, partnerId: f.partnerId || r.integrations[0]?.id || "" }));
      setError(null);
    } catch (e: any) {
      setError(e.message);
      setTickets([]);
    }
  };

  useEffect(() => {
    setTickets(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewId]);

  const submit = async () => {
    setBusy(true);
    setCreated(null);
    try {
      const r = await api<{ ticket: Ticket }>("/portal/tickets", {
        method: "POST",
        headers: { ...previewHeaders(persona), "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      setCreated(r.ticket);
      setForm((f) => ({ ...f, subject: "", description: "", severity: "Medium" }));
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const sampleOnly = previewId && !previewId.startsWith("req:");

  return (
    <div className="mx-auto max-w-6xl py-10">
      <Head>
        <title>Support</title>
      </Head>
      <h1 className="text-3xl font-bold">Support</h1>
      <p className="mb-6 max-w-3xl text-muted-foreground">
        {isStaffView
          ? "Every partner's tickets, as filed from the portal. Partners only see their own."
          : "Open a ticket with MeridianLink and track the ones you've opened. Tickets go straight to MeridianLink's support queue."}
      </p>

      {sampleOnly && (
        <div className="mb-6 rounded-md border p-6 text-center text-muted-foreground">
          Sample personas can't file tickets. Preview an approved partner to see theirs.
        </div>
      )}

      {!sampleOnly && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="min-w-0">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{isStaffView ? "All tickets" : "Your tickets"}</h2>
              <Button variant="outline" size="sm" onClick={load}>
                Refresh
              </Button>
            </div>
            {error && <div className="mb-3 text-sm text-red-600">{error}</div>}
            {!tickets && (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Spinner /> Loading tickets…
              </div>
            )}
            {tickets && tickets.length === 0 && !error && (
              <div className="rounded-md border p-8 text-center text-muted-foreground">No tickets yet.</div>
            )}
            {tickets && tickets.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {tickets.map((t) => (
                  <li key={t.id} className={`p-4 ${created?.id === t.id ? "bg-muted/50" : ""}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{t.number}</span>
                      <span className="font-medium">{t.subject}</span>
                      <span className="ml-auto flex gap-1">
                        {t.severity && <Pill tone={severityTone(t.severity)}>{t.severity}</Pill>}
                        <Pill tone={statusTone(t.status)}>{t.status || "Open"}</Pill>
                      </span>
                    </div>
                    {t.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{t.description}</p>}
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t.partner} · opened {new Date(t.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      {isStaffView && (
                        <>
                          {" · "}
                          <a className="underline" href={t.url} target="_blank" rel="noreferrer">
                            open in Notion ↗
                          </a>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!isStaffView && (
            <section className="h-fit rounded-lg border p-4 lg:sticky lg:top-36">
              <h2 className="mb-3 text-lg font-semibold">Open a ticket</h2>
              {integrations.length === 0 ? (
                <p className="text-sm text-muted-foreground">Tickets are available once MeridianLink approves your access request.</p>
              ) : (
                <div className="space-y-3 text-sm">
                  {integrations.length > 1 && (
                    <label className="block">
                      <span className="mb-1 block font-medium">Integration</span>
                      <select
                        id="ticket-integration"
                        className="w-full rounded-md border bg-background px-2 py-1.5"
                        value={form.partnerId}
                        onChange={(e) => setForm({ ...form, partnerId: e.target.value })}
                      >
                        {integrations.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.partnerName} · {i.lenderId}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="block">
                    <span className="mb-1 block font-medium">Subject</span>
                    <input
                      id="ticket-subject"
                      className="w-full rounded-md border bg-background px-2 py-1.5"
                      value={form.subject}
                      maxLength={200}
                      placeholder="e.g. 422 on SubmitApplication in the sandbox"
                      onChange={(e) => setForm({ ...form, subject: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium">Severity</span>
                    <select
                      id="ticket-severity"
                      className="w-full rounded-md border bg-background px-2 py-1.5"
                      value={form.severity}
                      onChange={(e) => setForm({ ...form, severity: e.target.value })}
                    >
                      <option>Low</option>
                      <option>Medium</option>
                      <option>High</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium">Description</span>
                    <textarea
                      id="ticket-description"
                      className="h-32 w-full rounded-md border bg-background px-2 py-1.5"
                      value={form.description}
                      maxLength={1800}
                      placeholder="What happened, what you expected, and a request ID from My API calls if you have one."
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                    />
                  </label>
                  <Button disabled={busy || !form.subject.trim() || !form.description.trim()} onClick={submit}>
                    {busy ? "Submitting…" : "Submit ticket"}
                  </Button>
                  {created && <p className="text-emerald-700 dark:text-emerald-300">Ticket {created.number} opened.</p>}
                  <p className="text-xs text-muted-foreground">
                    Filed in MeridianLink's ticketing system (Notion in this demo; Jira or Salesforce in production).
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
