/**
 * Schema publishing (MeridianLink staff).
 *
 * Upload a new Consumer API XSD, see whether it's safe to publish, then open
 * a pull request. Checks run here with the same code the generator uses
 * (scripts/xsd-core.mjs): the file is a valid schema, every API's elements
 * exist, every sample still matches, and which changes break existing
 * integrations. Merging the pull request regenerates OpenAPI, gateway routes,
 * validation, Postman and the change report, and deploys them together.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Head, Spinner } from "zudoku/components";
import { checkSchema, type SchemaReport } from "../../scripts/xsd-core.mjs";
import { usePortalApi } from "./partner-context";
import { Panel, Pill } from "./ui";

type Source = {
  xsdPath: string;
  xsd: string;
  manifest: any;
  samples: Record<string, string>;
  publishConfigured: boolean;
};

const STATUS: Record<string, { tone: "green" | "amber" | "red"; label: string }> = {
  pass: { tone: "green", label: "Pass" },
  warn: { tone: "amber", label: "Review" },
  fail: { tone: "red", label: "Fix" },
};

/** A realistic next version for the demo: adds an optional element and bumps the version. */
function sampleChange(xsd: string) {
  const current = /<xs:schema[^>]*\sversion="([^"]+)"/.exec(xsd)?.[1] ?? "1.0";
  const [maj, min] = current.split(".").map(Number);
  const next = `${maj}.${(min || 0) + 1}`;
  return xsd
    .replace(/(<xs:schema[^>]*\sversion=")[^"]+"/, `$1${next}"`)
    .replace(
      /(<xs:element name="VIN"[^>]*\/>)/,
      `$1\n      <xs:element name="Trim" type="xs:string" minOccurs="0">\n        <xs:annotation><xs:documentation>Vehicle trim level, e.g. "EX-L".</xs:documentation></xs:annotation>\n      </xs:element>`,
    );
}

export function SchemaPublishingPage() {
  const api = usePortalApi();
  const [source, setSource] = useState<Source | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [xsdText, setXsdText] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState<{ pullRequest?: string; error?: string } | null>(null);
  const [onlyBreaking, setOnlyBreaking] = useState(false);

  useEffect(() => {
    api<Source>("/portal/schema").then(setSource, (e) => setLoadError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const report: SchemaReport | null = useMemo(() => {
    if (!source || !xsdText) return null;
    try {
      return checkSchema({ xsdText, currentXsdText: source.xsd, manifest: source.manifest, samples: source.samples });
    } catch (e: any) {
      return { ok: false, checks: [{ status: "fail", title: "Check failed", detail: String(e.message ?? e) }], diff: [], version: null };
    }
  }, [source, xsdText]);

  const currentVersion = source ? /<xs:schema[^>]*\sversion="([^"]+)"/.exec(source.xsd)?.[1] : undefined;
  const load = (name: string, text: string) => {
    setFileName(name);
    setXsdText(text);
    setResult(null);
  };
  const onFile = async (f: File | undefined) => {
    if (f) load(f.name, await f.text());
  };

  const publish = async () => {
    if (!xsdText) return;
    setPublishing(true);
    setResult(null);
    try {
      const r = await api<{ pullRequest: string }>("/portal/schema/publish", {
        method: "POST",
        body: JSON.stringify({ xsd: xsdText, notes }),
      });
      setResult({ pullRequest: r.pullRequest });
    } catch (e: any) {
      setResult({ error: e.message });
    } finally {
      setPublishing(false);
    }
  };

  const diff = (report?.diff ?? []).filter((d) => !onlyBreaking || d.breaking);
  const breaking = (report?.diff ?? []).filter((d) => d.breaking).length;

  return (
    <div className="mx-auto max-w-5xl py-10">
      <Head>
        <title>Schema publishing</title>
      </Head>
      <h1 className="text-3xl">Schema publishing</h1>
      <p className="mb-6 max-w-3xl text-muted-foreground">
        Upload a new Consumer API XSD. It's checked here first; publishing opens a pull request, and merging it regenerates the
        API docs, OpenAPI, gateway routes, validation rules and Postman collections, then deploys them together.
      </p>

      {loadError && <div className="text-red-600">{loadError}</div>}
      {!source && !loadError && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> Loading the live schema…
        </div>
      )}

      {source && (
        <div className="space-y-6">
          <Panel title="1. Upload" right={<Pill>Live: v{currentVersion} · {source.xsdPath}</Pill>}>
            <label
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-center text-sm hover:bg-muted"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void onFile(e.dataTransfer.files[0]);
              }}
            >
              <input id="xsd-file" type="file" accept=".xsd,.xml" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
              <span className="font-medium">{fileName ?? "Drop an .xsd file here, or click to choose one"}</span>
              <span className="text-muted-foreground">Checked in your browser. Nothing is published until you click Publish.</span>
            </label>
            <div className="mt-3 text-sm">
              <button className="text-primary underline" onClick={() => load(`consumer-api (sample change).xsd`, sampleChange(source.xsd))}>
                Use a sample change
              </button>
              <span className="text-muted-foreground"> · adds an optional Vehicle/Trim element and bumps the version, for a demo</span>
            </div>
          </Panel>

          {report && (
            <Panel
              title="2. Checks"
              right={<Pill tone={report.ok ? "green" : "red"}>{report.ok ? `Ready to publish v${report.version}` : "Fix before publishing"}</Pill>}
            >
              <ul className="divide-y text-sm">
                {report.checks.map((c, i) => (
                  <li key={i} className="flex items-start gap-3 py-2">
                    <span className="w-16 shrink-0">
                      <Pill tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Pill>
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium">{c.title}</div>
                      <div className="break-words text-muted-foreground">{c.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {report && report.diff.length > 0 && (
            <Panel
              title={`3. What changes · v${report.currentVersion} → v${report.version}`}
              right={
                <label className="flex items-center gap-2 text-sm">
                  <input id="only-breaking" type="checkbox" checked={onlyBreaking} onChange={(e) => setOnlyBreaking(e.target.checked)} />
                  Breaking only ({breaking})
                </label>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3">Change</th>
                      <th className="py-2 pr-3">Element</th>
                      <th className="py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.map((d, i) => (
                      <tr key={i} className="border-t align-top">
                        <td className="py-2 pr-3">
                          <Pill tone={d.breaking ? "red" : d.kind === "Deprecated" ? "amber" : d.kind === "Added" ? "green" : "neutral"}>
                            {d.breaking ? `${d.kind} · breaking` : d.kind}
                          </Pill>
                        </td>
                        <td className="break-all py-2 pr-3 font-mono text-xs">{d.path}</td>
                        <td className="py-2">{d.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {report && (
            <Panel title="4. Publish">
              <div className="space-y-3 text-sm">
                <label className="block">
                  <span className="mb-1 block font-medium">Notes for reviewers (optional)</span>
                  <textarea
                    id="publish-notes"
                    className="w-full rounded-md border bg-background px-3 py-2"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Why this change, and which partners need to know"
                  />
                </label>
                {!source.publishConfigured && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                    Publishing isn't connected to GitHub yet. Add <code>ML_GITHUB_TOKEN</code> and <code>ML_GITHUB_REPO</code> to the
                    gateway's environment variables. The checks above still work.
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button disabled={!report.ok || publishing || !source.publishConfigured} onClick={publish}>
                    {publishing ? "Opening pull request…" : `Publish v${report.version ?? "?"}`}
                  </Button>
                  {!report.ok && <span className="text-muted-foreground">Fix the failed checks first.</span>}
                </div>
                {result?.pullRequest && (
                  <div className="text-emerald-700 dark:text-emerald-300">
                    Pull request opened:{" "}
                    <a className="underline" href={result.pullRequest} target="_blank" rel="noreferrer">
                      {result.pullRequest}
                    </a>
                    . Docs and the gateway update when it's merged.
                  </div>
                )}
                {result?.error && <div className="text-red-600">{result.error}</div>}
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
