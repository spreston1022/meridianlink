/**
 * "My APIs": the API reference, trimmed per viewer.
 *
 * The gateway builds the spec for the signed-in user (GET /portal/openapi.json,
 * see modules/portal-api.ts#getMySpec): only the operations MeridianLink
 * approved for them, so nothing they can't call ever reaches the browser.
 * Staff get the full catalog, or a partner's view when using "preview as".
 *
 * This page fetches and renders that spec itself (rather than Zudoku's
 * URL-based OpenAPI loader), so it works with the viewer's login and has no
 * build-time copy of the spec.
 */
import { useEffect, useMemo, useState } from "react";
import { Head, Markdown, Spinner, useMDXComponents } from "zudoku/components";
import { findPersona, localCalls, previewHeaders, previewPartnerId, usePartner, usePortalApi } from "./partner-context";
import { OP_LABELS, Panel, Pill } from "./ui";

type Param = { name: string; in: string; required?: boolean; description?: string; example?: string; schema?: any };
type Op = {
  method: string;
  path: string;
  operationId: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: Param[];
  requestBody?: { content?: Record<string, { example?: string }> };
  responses?: Record<string, { description?: string; content?: Record<string, { example?: string }> }>;
};
type Spec = {
  info: { title: string; version: string; description?: string };
  servers?: { url: string }[];
  tags?: { name: string }[];
  paths: Record<string, Record<string, any>>;
};

const METHODS = ["get", "post", "put", "patch", "delete"];
const METHOD_TONE: Record<string, string> = {
  get: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  post: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  put: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  patch: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  delete: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
};

const Method = ({ m }: { m: string }) => (
  <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${METHOD_TONE[m] ?? "bg-muted"}`}>{m}</span>
);

const Code = ({ children }: { children: string }) => (
  <pre className="max-h-80 overflow-auto rounded-md border bg-muted/50 p-3 text-xs leading-relaxed">
    <code>{children}</code>
  </pre>
);

type Call = {
  requestId: string;
  time: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  lines: { time: string; severity: string; message: string }[];
};

const LINE_TONE: Record<string, string> = {
  "[ok]": "text-emerald-700 dark:text-emerald-300",
  "[blocked]": "text-red-600",
  "[invalid]": "text-red-600",
  "[warning]": "text-amber-600",
};

/** Does a logged route path belong to this operation? (handles {param}, :param and concrete URLs) */
function matchesOperation(op: Op, call: Call) {
  if (!call.path || (call.method && call.method.toLowerCase() !== op.method)) return false;
  const norm = (p: string) => p.replace(/\{[^}]+\}|:[\w]+/g, "*");
  if (norm(call.path) === norm(op.path)) return true;
  const re = new RegExp("^" + op.path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\\\{[^}]+\\\}|\{[^}]+\}/g, "[^/]+") + "$");
  return re.test(call.path.split("?")[0]);
}

/** Recent calls to this API with the gateway's log lines (from /portal/logs). */
function GatewayLog({ op, refreshKey }: { op: Op; refreshKey: number }) {
  const api = usePortalApi();
  const { previewId } = usePartner();
  const previewing = previewPartnerId(previewId);
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      if (previewing === "sample") {
        setCalls([]);
        return;
      }
      // While previewing a real partner, show only that partner's calls.
      const r = await api<{ calls: Call[] }>(`/portal/logs${previewing ? `?partnerId=${encodeURIComponent(previewing)}` : ""}`);
      // Plus 401s from this browser, which the gateway can't attribute to a partner.
      const unattributed = localCalls().map(
        (c): Call => ({
          requestId: c.requestId,
          time: c.time,
          method: c.method,
          path: c.path,
          status: c.status,
          lines: [
            {
              time: c.time,
              severity: "WARN",
              message: `[blocked] ${c.detail}. The call had no valid API key, so the gateway rejected it before it reached your sandbox lender. Pick your key under Authentication in the playground. (Shown from this browser only: without a key the gateway can't tell whose call it was.)`,
            },
          ],
        }),
      );
      setCalls(
        [...r.calls, ...unattributed]
          .filter((c) => matchesOperation(op, c))
          .sort((a, b) => String(b.time).localeCompare(String(a.time)))
          .slice(0, 5),
      );
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (refreshKey === 0) return;
    void load();
    // Logs arrive a few seconds after a call; check again shortly.
    const t1 = window.setTimeout(load, 4000);
    const t2 = window.setTimeout(load, 9000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-medium">Gateway log · your recent calls to this API</span>
        <button className="text-primary underline" disabled={loading} onClick={load}>
          {loading ? "Refreshing…" : calls ? "Refresh" : "Show"}
        </button>
      </div>
      {error && <div className="text-xs text-muted-foreground">{error}</div>}
      {calls && calls.length === 0 && (
        <div className="text-xs text-muted-foreground">No calls to this API in the last 24 hours. Send one from the playground.</div>
      )}
      {calls && calls.length > 0 && (
        <ul className="space-y-2">
          {calls.map((c) => (
            <li key={c.requestId} className="rounded border bg-background p-2">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                <span className="tabular-nums text-muted-foreground">{new Date(c.time).toLocaleTimeString()}</span>
                {c.status && <Pill tone={c.status < 300 ? "green" : c.status < 500 ? "amber" : "red"}>{c.status}</Pill>}
                {c.durationMs != null && <span className="text-muted-foreground">{c.durationMs} ms</span>}
              </div>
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
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Zudoku's built-in playground, pre-filled for this operation. The partner picks their API key in it. */
function PlaygroundButton({ op, server, values, onOpen }: { op: Op; server: string; values: Record<string, string>; onOpen: () => void }) {
  const { OpenPlaygroundButton } = useMDXComponents() as any;
  if (!OpenPlaygroundButton || !server) return null;
  const pathParams = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], defaultValue: values[m[1]] ?? "", isRequired: true }));
  const body = op.requestBody?.content?.["application/xml"]?.example?.replaceAll("{lenderId}", values.lenderId ?? "{lenderId}");
  return (
    <span onClickCapture={onOpen}>
      <OpenPlaygroundButton
        server={server}
        url={op.path}
        method={op.method.toUpperCase()}
        pathParams={pathParams}
        headers={[
          ...(body ? [{ name: "Content-Type", defaultValue: "application/xml", defaultActive: true }] : []),
          { name: "X-ML-Schema-Version", defaultValue: "", defaultActive: false },
        ]}
        defaultBody={body ?? ""}
      />
    </span>
  );
}

function Operation({ op, server, values }: { op: Op; server: string; values: Record<string, string> }) {
  const params = op.parameters ?? [];
  const reqExample = op.requestBody?.content?.["application/xml"]?.example;
  const responses = Object.entries(op.responses ?? {});
  const ok = responses.find(([code]) => code.startsWith("2"));
  const okExample = ok?.[1].content?.["application/xml"]?.example;
  const [logKey, setLogKey] = useState(0);

  return (
    <section id={op.operationId} className="scroll-mt-24">
      <Panel
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Method m={op.method} /> {op.summary ?? OP_LABELS[op.operationId] ?? op.operationId}
          </span>
        }
        right={<PlaygroundButton op={op} server={server} values={values} onOpen={() => setLogKey((k) => k + 1)} />}
      >
        <div className="space-y-4 text-sm">
          <code className="block break-all text-xs text-muted-foreground">{op.path}</code>
          {op.description && <Markdown className="prose prose-sm max-w-none dark:prose-invert" content={op.description} />}

          {params.length > 0 && (
            <div>
              <div className="mb-1 font-medium">Parameters</div>
              <table className="w-full text-left text-xs">
                <tbody>
                  {params.map((p) => (
                    <tr key={p.in + p.name} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-mono">
                        {p.name}
                        {p.required && <span className="text-red-600">*</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-muted-foreground">{p.in}</td>
                      <td className="py-1.5">{p.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {reqExample && (
              <div>
                <div className="mb-1 font-medium">Example request (XML)</div>
                <Code>{reqExample}</Code>
              </div>
            )}
            {okExample && (
              <div>
                <div className="mb-1 font-medium">Example response · {ok![0]}</div>
                <Code>{okExample}</Code>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1 font-medium">Responses</div>
            <ul className="space-y-0.5 text-xs">
              {responses.map(([code, r]) => (
                <li key={code}>
                  <span className={`font-mono font-semibold ${code.startsWith("2") ? "text-emerald-600" : "text-muted-foreground"}`}>{code}</span>{" "}
                  {r.description}
                </li>
              ))}
            </ul>
          </div>

          <GatewayLog op={op} refreshKey={logKey} />
        </div>
      </Panel>
    </section>
  );
}

export function ApiReferencePage() {
  const api = usePortalApi();
  const { me, previewId, effective } = usePartner();
  const [spec, setSpec] = useState<Spec | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Staff "preview as": ask the gateway for that partner's view. The gateway
  // only honours these headers for MeridianLink staff.
  const persona = findPersona(previewId);

  useEffect(() => {
    setSpec(null);
    setError(null);
    const headers = previewHeaders(persona);
    api<Spec>("/portal/openapi.json", { headers }).then(setSpec, (e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewId]);

  const ops = useMemo<Op[]>(
    () =>
      spec
        ? Object.entries(spec.paths).flatMap(([path, item]) =>
            METHODS.filter((m) => item[m]).map((m) => ({ ...item[m], method: m, path })),
          )
        : [],
    [spec],
  );
  const groups = useMemo(() => {
    const order = (spec?.tags ?? []).map((t) => t.name);
    const by = new Map<string, Op[]>();
    for (const op of ops) {
      const tag = op.tags?.[0] ?? "Other";
      by.set(tag, [...(by.get(tag) ?? []), op]);
    }
    return [...by.entries()].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  }, [ops, spec]);

  // Pre-fill the playground with the partner's own sandbox lender, when there is one.
  // Previewing a real partner: their lender. Sample personas have none.
  const lenderId = persona ? persona.lenderId : me?.memberships.find((m) => m.status === "approved")?.lenderId ?? undefined;
  const sampleApp = `APP-${(persona?.loanTypes ?? effective.loanTypes)[0] ?? "VL"}-20261201-0042`;
  const values: Record<string, string> = { ...(lenderId ? { lenderId } : {}), applicationId: sampleApp };
  const server = spec?.servers?.[0]?.url ?? "";

  return (
    <div className="mx-auto max-w-6xl py-10">
      <Head>
        <title>My APIs</title>
      </Head>
      <div className="mb-6">
        <h1 className="text-3xl font-bold">My APIs</h1>
        <p className="text-muted-foreground">
          {persona
            ? `Previewing ${persona.partnerName}: exactly the operations that partner can see and call.`
            : spec?.info.description ?? "The operations enabled for your account."}
        </p>
        {spec && (
          <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Pill>{spec.info.title} v{spec.info.version}</Pill>
            <Pill>{ops.length} operation{ops.length === 1 ? "" : "s"}</Pill>
            {server && <Pill>{server}</Pill>}
          </div>
        )}
      </div>

      {error && <div className="text-red-600">{error}</div>}
      {!spec && !error && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> Loading your APIs…
        </div>
      )}
      {spec && ops.length === 0 && (
        <div className="rounded-md border p-8 text-center text-muted-foreground">{spec.info.description}</div>
      )}

      {ops.length > 0 && (
        <div className="grid gap-8 xl:grid-cols-[1fr_200px]">
          <div className="min-w-0 space-y-6">
            {groups.map(([tag, list]) => (
              <div key={tag} className="space-y-4">
                <h2 className="text-xl font-semibold">{tag}</h2>
                {list.map((op) => (
                  <Operation key={op.operationId} op={op} server={server} values={values} />
                ))}
              </div>
            ))}
          </div>
          {/* "On this page", like Zudoku's docs pages: keeps one sidebar on the left. */}
          <nav aria-label="On this page" className="hidden text-xs xl:sticky xl:top-36 xl:block xl:self-start">
            <div className="mb-2 font-medium text-muted-foreground">On this page</div>
            {groups.map(([tag, list]) => (
              <div key={tag} className="mb-3">
                <div className="mb-1 font-semibold">{tag}</div>
                <ul className="space-y-1 border-l pl-2">
                  {list.map((op) => (
                    <li key={op.operationId}>
                      <a className="block truncate text-muted-foreground hover:text-foreground" href={`#${op.operationId}`}>
                        {op.summary ?? op.operationId}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
