/**
 * "My API calls": the partner's recent calls to the sandbox, with the
 * gateway's verdict on each (R5 log viewer). Approved partners only; staff
 * can open any partner's calls from the Approvals page (?partner=<id>).
 */
import { useEffect, useState } from "react";
import { Button, Head, Spinner } from "zudoku/components";
import { usePortalApi } from "./partner-context";
import { Pill } from "./ui";

type Line = { time: string; severity: string; message: string };
type Call = {
  requestId: string;
  time: string;
  method?: string;
  path?: string;
  status?: number;
  partner: string;
  lenderId: string;
  durationMs?: number;
  lines: Line[];
};

const statusTone = (s?: number) => (!s ? "neutral" : s < 300 ? "green" : s < 500 ? "amber" : "red");
const LINE_TONE: Record<string, string> = {
  "[ok]": "text-emerald-700 dark:text-emerald-300",
  "[blocked]": "text-red-600",
  "[invalid]": "text-red-600",
  "[warning]": "text-amber-600",
};

export function CallLogPage() {
  const api = usePortalApi();
  const partnerId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("partner");
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const r = await api<{ calls: Call[] }>(`/portal/logs${partnerId ? `?partnerId=${encodeURIComponent(partnerId)}` : ""}`);
      setCalls(r.calls);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    if (!auto) return;
    const id = window.setInterval(load, 10_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, partnerId]);

  return (
    <div className="mx-auto max-w-6xl py-10">
      <Head>
        <title>My API calls</title>
      </Head>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">{partnerId ? "Partner API calls" : "My API calls"}</h1>
          <p className="max-w-3xl text-muted-foreground">
            Your calls to the sandbox in the last 24 hours, newest first, with the gateway's log lines for each: whether it was
            allowed or blocked and why, missing XML elements, and warnings for deprecated fields or old schema versions.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input id="auto-refresh" type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-refresh
          </label>
          <Button variant="outline" disabled={loading} onClick={load}>
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      </div>

      {error && <div className="rounded-md border p-6 text-center text-muted-foreground">{error}</div>}
      {!calls && !error && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> Loading your calls…
        </div>
      )}
      {calls && calls.length === 0 && (
        <div className="rounded-md border p-8 text-center text-muted-foreground">
          No calls yet. Use <em>Try it</em> on My APIs, or curl with your API key; calls appear here within a few seconds.
        </div>
      )}
      {calls && calls.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-muted text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Request</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Gateway detail</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.requestId} className="border-t align-top">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                    {c.time ? new Date(c.time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" }) : "-"}
                  </td>
                  <td className="px-3 py-2">
                    <span className="mr-2 font-mono text-xs font-semibold uppercase">{c.method ?? ""}</span>
                    <span className="break-all font-mono text-xs">{c.path ?? ""}</span>
                    <div className="text-xs text-muted-foreground">
                      {c.partner} · {c.lenderId}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {c.status ? <Pill tone={statusTone(c.status)}>{c.status}</Pill> : "-"}
                    {c.durationMs != null && <div className="mt-1 text-xs text-muted-foreground">{c.durationMs} ms</div>}
                  </td>
                  <td className="px-3 py-2">
                    {c.lines.length === 0 ? (
                      <span className="text-muted-foreground">No gateway detail</span>
                    ) : (
                      <ol className="space-y-0.5 font-mono text-[11px]">
                        {c.lines.map((l, i) => {
                          const tag = Object.keys(LINE_TONE).find((t) => l.message.startsWith(t));
                          return (
                            <li key={i} className={`break-words ${tag ? LINE_TONE[tag] : ""}`}>
                              {l.message}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    <div className="mt-1 font-mono text-[10px] text-muted-foreground">request {c.requestId.slice(0, 8)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
