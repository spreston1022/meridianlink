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
import { Button, Head, Markdown, Spinner } from "zudoku/components";
import { findPersona, previewHeaders, usePartner, usePortalApi } from "./partner-context";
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

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function curlFor(op: Op, server: string, values: Record<string, string>) {
  const url = server + op.path.replace(/\{(\w+)\}/g, (_, n) => values[n] ?? `{${n}}`);
  const lines = [`curl -X ${op.method.toUpperCase()} ${shellQuote(url)}`, `  -H 'Authorization: Bearer '"$ML_API_KEY"`];
  const body = op.requestBody?.content?.["application/xml"]?.example;
  if (body) {
    lines.push(`  -H 'Content-Type: application/xml'`);
    lines.push(`  --data-binary ${shellQuote(body.replaceAll("{lenderId}", values.lenderId ?? "{lenderId}"))}`);
  }
  return lines.join(" \\\n");
}

function CopyButton({ text, label = "Copy curl" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: the command is shown below */
        }
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

type LogLine = { time: string; severity: string; message: string };
type KeyList = { data: { id: string; label: string; apiKeys: { key: string }[] }[] };

const LINE_TONE: Record<string, string> = {
  "[ok]": "text-emerald-700 dark:text-emerald-300",
  "[blocked]": "text-red-600",
  "[invalid]": "text-red-600",
  "[warning]": "text-amber-600",
};

/** Send a real request to the sandbox with the partner's own key, then show the gateway's log lines for it. */
function TryIt({ op, server, values }: { op: Op; server: string; values: Record<string, string> }) {
  const api = usePortalApi();
  const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  const [params, setParams] = useState<Record<string, string>>(() =>
    Object.fromEntries(names.map((n) => [n, values[n] ?? ""])),
  );
  const sample = op.requestBody?.content?.["application/xml"]?.example ?? "";
  const [body, setBody] = useState(sample.replaceAll("{lenderId}", values.lenderId ?? "{lenderId}"));
  const [schemaVersion, setSchemaVersion] = useState("");
  const [sending, setSending] = useState(false);
  const [res, setRes] = useState<{ status: number; ms: number; headers: [string, string][]; body: string; rid: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<LogLine[] | null>(null);
  const [logState, setLogState] = useState<"idle" | "waiting" | "done" | "none">("idle");

  const send = async () => {
    setSending(true);
    setError(null);
    setRes(null);
    setLines(null);
    setLogState("idle");
    try {
      const keys = await api<KeyList>("/portal/keys");
      const key = keys.data.find((c) => c.label.includes(params.lenderId ?? "") && c.apiKeys[0])?.apiKeys[0]?.key ?? keys.data[0]?.apiKeys[0]?.key;
      if (!key || key.startsWith("not-issued")) throw new Error("You need an approved access request with an API key to send test calls.");
      const url = server + op.path.replace(/\{(\w+)\}/g, (_, n) => encodeURIComponent(params[n] ?? ""));
      const headers: Record<string, string> = { authorization: `Bearer ${key}` };
      if (op.requestBody) headers["content-type"] = "application/xml";
      if (schemaVersion) headers["x-ml-schema-version"] = schemaVersion;
      const t0 = performance.now();
      const r = await fetch(url, { method: op.method.toUpperCase(), headers, body: op.requestBody ? body : undefined });
      const text = await r.text();
      const shown = ["zp-rid", "x-ml-lender", "x-ml-environment", "x-ml-schema-version", "x-ml-deprecation-warning", "x-ml-version-mismatch", "retry-after", "content-type"];
      const rid = r.headers.get("zp-rid");
      setRes({
        status: r.status,
        ms: Math.round(performance.now() - t0),
        headers: shown.flatMap((h) => (r.headers.get(h) ? [[h, r.headers.get(h)!] as [string, string]] : [])),
        body: text,
        rid,
      });
      if (rid) void pollLogs(rid);
      else setLogState("none");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  };

  const pollLogs = async (rid: string) => {
    setLogState("waiting");
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 1500 : 2500));
      try {
        const r = await api<{ lines: LogLine[] }>(`/portal/logs/${encodeURIComponent(rid)}`);
        if (r.lines.length) {
          setLines(r.lines);
          setLogState("done");
          return;
        }
      } catch {
        /* not ingested yet; retry */
      }
    }
    setLogState("none");
  };

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-end gap-3">
        {names.map((n) => (
          <label key={n} className="grid gap-1 text-xs">
            <span className="font-mono text-muted-foreground">{n}</span>
            <input
              id={`try-${op.operationId}-${n}`}
              className="w-56 rounded-md border bg-background px-2 py-1 font-mono text-xs"
              value={params[n] ?? ""}
              onChange={(e) => setParams({ ...params, [n]: e.target.value })}
            />
          </label>
        ))}
        <label className="grid gap-1 text-xs">
          <span className="font-mono text-muted-foreground">X-ML-Schema-Version</span>
          <input
            id={`try-${op.operationId}-version`}
            className="w-24 rounded-md border bg-background px-2 py-1 font-mono text-xs"
            value={schemaVersion}
            placeholder="optional"
            onChange={(e) => setSchemaVersion(e.target.value)}
          />
        </label>
        <Button size="sm" disabled={sending} onClick={send}>
          {sending ? "Sending…" : "Send"}
        </Button>
      </div>
      {op.requestBody && (
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Request body (XML). Edit it to try a missing or deprecated element.</span>
          <textarea
            id={`try-${op.operationId}-body`}
            className="min-h-40 rounded-md border bg-background p-2 font-mono text-xs"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
      )}
      {error && <div className="text-sm text-red-600">{error}</div>}
      {res && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2 text-xs">
              <span className="font-medium">Response</span>
              <Pill tone={res.status < 300 ? "green" : res.status < 500 ? "amber" : "red"}>{res.status}</Pill>
              <span className="text-muted-foreground">{res.ms} ms</span>
            </div>
            {res.headers.length > 0 && (
              <div className="mb-2 space-y-0.5 font-mono text-[11px]">
                {res.headers.map(([k, v]) => (
                  <div key={k} className="break-all"><span className="text-muted-foreground">{k}:</span> {v}</div>
                ))}
              </div>
            )}
            <Code>{res.body || "(empty body)"}</Code>
          </div>
          <div className="min-w-0">
            <div className="mb-1 text-xs font-medium">Gateway log for this request</div>
            {logState === "waiting" && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner /> Waiting for the gateway logs (a few seconds)…
              </div>
            )}
            {logState === "none" && <div className="text-xs text-muted-foreground">No log lines arrived yet. Check My API calls in a moment.</div>}
            {lines && (
              <ol className="space-y-1 rounded-md border bg-background p-2 font-mono text-[11px]">
                {lines.map((l, i) => {
                  const tag = Object.keys(LINE_TONE).find((t) => l.message.startsWith(t));
                  return (
                    <li key={i} className={`break-words ${tag ? LINE_TONE[tag] : ""}`}>
                      <span className="text-muted-foreground">{new Date(l.time).toLocaleTimeString()}</span> {l.message}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Operation({ op, server, values }: { op: Op; server: string; values: Record<string, string> }) {
  const params = op.parameters ?? [];
  const reqExample = op.requestBody?.content?.["application/xml"]?.example;
  const responses = Object.entries(op.responses ?? {});
  const ok = responses.find(([code]) => code.startsWith("2"));
  const okExample = ok?.[1].content?.["application/xml"]?.example;
  const curl = curlFor(op, server, values);

  return (
    <section id={op.operationId} className="scroll-mt-24">
      <Panel
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Method m={op.method} /> {op.summary ?? OP_LABELS[op.operationId] ?? op.operationId}
          </span>
        }
        right={<CopyButton text={curl} />}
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

          <div>
            <div className="mb-1 font-medium">Try it</div>
            <TryIt op={op} server={server} values={values} />
          </div>

          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">curl</summary>
            <div className="mt-2">
              <Code>{curl}</Code>
            </div>
          </details>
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

  // Pre-fill curl with the partner's own sandbox lender, when there is one.
  const lenderId = persona ? undefined : me?.memberships.find((m) => m.status === "approved")?.lenderId ?? undefined;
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
        <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
          <nav className="text-sm lg:sticky lg:top-24 lg:self-start">
            {groups.map(([tag, list]) => (
              <div key={tag} className="mb-4">
                <div className="mb-1 font-semibold">{tag}</div>
                <ul className="space-y-1">
                  {list.map((op) => (
                    <li key={op.operationId}>
                      <a className="flex items-center gap-2 text-muted-foreground hover:text-foreground" href={`#${op.operationId}`}>
                        <Method m={op.method} />
                        <span className="truncate">{op.summary ?? op.operationId}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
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
        </div>
      )}
    </div>
  );
}
