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
import {
  checkSchema,
  parseXsd,
  skeletonXml,
  unusedRoots,
  type NewOperation,
  type SchemaReport,
} from "../../scripts/xsd-core.mjs";
import { usePortalApi } from "./partner-context";
import { inputCls, Panel, Pill } from "./ui";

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

/** Demo: a new "refinance offers" API, with its messages added to the schema. */
const REFINANCE_XSD = `
  <xs:element name="RefinanceOfferRequest">
    <xs:annotation><xs:documentation>Ask the lender for refinance offers on an existing vehicle loan application.</xs:documentation></xs:annotation>
    <xs:complexType>
      <xs:sequence>
        <xs:element name="ApplicationId" type="xs:string"/>
        <xs:element name="CurrentRate" type="xs:decimal"/>
        <xs:element name="CurrentBalance" type="xs:decimal"/>
        <xs:element name="TermMonths" type="xs:int" minOccurs="0"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>

  <xs:element name="RefinanceOfferResponse">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="ApplicationId" type="xs:string"/>
        <xs:element name="LoanType" type="ml:LoanType"/>
        <xs:element name="Offer" maxOccurs="unbounded">
          <xs:complexType>
            <xs:sequence>
              <xs:element name="Rate" type="xs:decimal"/>
              <xs:element name="TermMonths" type="xs:int"/>
              <xs:element name="MonthlyPayment" type="xs:decimal"/>
            </xs:sequence>
          </xs:complexType>
        </xs:element>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
`;
const REFINANCE_REQUEST = `<?xml version="1.0" encoding="UTF-8"?>
<RefinanceOfferRequest xmlns="urn:meridianlink:consumer:v1">
  <ApplicationId>{applicationId}</ApplicationId>
  <CurrentRate>8.49</CurrentRate>
  <CurrentBalance>21450.00</CurrentBalance>
  <TermMonths>60</TermMonths>
</RefinanceOfferRequest>
`;
const REFINANCE_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<RefinanceOfferResponse xmlns="urn:meridianlink:consumer:v1">
  <ApplicationId>{applicationId}</ApplicationId>
  <LoanType>VL</LoanType>
  <Offer>
    <Rate>6.24</Rate>
    <TermMonths>60</TermMonths>
    <MonthlyPayment>417.18</MonthlyPayment>
  </Offer>
  <Offer>
    <Rate>6.74</Rate>
    <TermMonths>48</TermMonths>
    <MonthlyPayment>510.62</MonthlyPayment>
  </Offer>
</RefinanceOfferResponse>
`;

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

type ApiDraft = {
  operationId: string;
  summary: string;
  method: string;
  path: string;
  tag: string;
  categories: string[];
  requestElement: string;
  responseElement: string;
  requestSample: string;
  responseSample: string;
};

const emptyDraft = (): ApiDraft => ({
  operationId: "",
  summary: "",
  method: "post",
  path: "/consumer/v1/lenders/{lenderId}/",
  tag: "Applications",
  categories: [],
  requestElement: "",
  responseElement: "",
  requestSample: "",
  responseSample: "",
});

function toOperation(d: ApiDraft): { op: NewOperation; samples: Record<string, string> } {
  const base = `samples/${kebab(d.operationId || "new-api")}`;
  const samples: Record<string, string> = {};
  const op: NewOperation = {
    operationId: d.operationId,
    method: d.method,
    path: d.path,
    summary: d.summary,
    tag: d.tag || "Applications",
    categories: d.categories,
    response: { element: d.responseElement, sample: `${base}.response.xml` },
  };
  samples[op.response.sample] = d.responseSample;
  if (d.requestElement) {
    op.request = { element: d.requestElement, sample: `${base}.request.xml` };
    samples[op.request.sample] = d.requestSample;
  }
  return { op, samples };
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
  const [drafts, setDrafts] = useState<ApiDraft[]>([]);

  useEffect(() => {
    api<Source>("/portal/schema").then(setSource, (e) => setLoadError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsed = useMemo(() => {
    try {
      return xsdText ? parseXsd(xsdText) : null;
    } catch {
      return null;
    }
  }, [xsdText]);
  const candidates = parsed && source ? unusedRoots(parsed, source.manifest) : [];
  const newApis = drafts.map(toOperation);

  const report: SchemaReport | null = useMemo(() => {
    if (!source || !xsdText) return null;
    try {
      return checkSchema({
        xsdText,
        currentXsdText: source.xsd,
        manifest: source.manifest,
        samples: { ...source.samples, ...Object.assign({}, ...newApis.map((a) => a.samples)) },
        newOperations: newApis.map((a) => a.op),
      });
    } catch (e: any) {
      return { ok: false, checks: [{ status: "fail", title: "Check failed", detail: String(e.message ?? e) }], diff: [], version: null };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, xsdText, JSON.stringify(drafts)]);

  const currentVersion = source ? /<xs:schema[^>]*\sversion="([^"]+)"/.exec(source.xsd)?.[1] : undefined;
  const load = (name: string, text: string, apis: ApiDraft[] = []) => {
    setFileName(name);
    setXsdText(text);
    setDrafts(apis);
    setResult(null);
  };
  const loadSampleNewApi = () => {
    if (!source) return;
    const current = /<xs:schema[^>]*\sversion="([^"]+)"/.exec(source.xsd)?.[1] ?? "1.0";
    const [maj, min] = current.split(".").map(Number);
    const xsd = source.xsd
      .replace(/(<xs:schema[^>]*\sversion=")[^"]+"/, `$1${maj}.${(min || 0) + 1}"`)
      .replace("</xs:schema>", `${REFINANCE_XSD}\n</xs:schema>`);
    load("consumer-api (new refinance API).xsd", xsd, [
      {
        operationId: "getRefinanceOffers",
        summary: "Get refinance offers",
        method: "post",
        path: "/consumer/v1/lenders/{lenderId}/applications/{applicationId}/refinance-offers",
        tag: "Applications",
        categories: ["auto-lead-gen"],
        requestElement: "RefinanceOfferRequest",
        responseElement: "RefinanceOfferResponse",
        requestSample: REFINANCE_REQUEST,
        responseSample: REFINANCE_RESPONSE,
      },
    ]);
  };
  const updateDraft = (i: number, patch: Partial<ApiDraft>) =>
    setDrafts((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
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
        body: JSON.stringify({
          xsd: xsdText,
          notes,
          operations: newApis.map((a) => a.op),
          samples: Object.assign({}, ...newApis.map((a) => a.samples)),
        }),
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
              <span className="text-muted-foreground"> · updates an existing API (adds an optional Vehicle/Trim)</span>
              <br />
              <button className="text-primary underline" onClick={loadSampleNewApi}>
                Use a sample new API
              </button>
              <span className="text-muted-foreground"> · adds a "Get refinance offers" API with its messages and samples</span>
            </div>
          </Panel>

          {xsdText && parsed && (
            <Panel
              title="New APIs (optional)"
              right={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!candidates.length}
                  onClick={() =>
                    setDrafts((ds) => [...ds, { ...emptyDraft(), responseElement: candidates.find((c) => /Response$/.test(c)) ?? candidates[0] ?? "" }])
                  }
                >
                  Add an API
                </Button>
              }
            >
              <p className="text-sm text-muted-foreground">
                {candidates.length
                  ? `The schema has message elements no API uses yet: ${candidates.join(", ")}. Add an API to expose them. New APIs start ungranted: no partner can call or see one until an approver ticks it.`
                  : "To add an API, include its request and response elements in the XSD first."}
              </p>
              {drafts.map((d, i) => {
                const elements = Object.keys(parsed.elements);
                return (
                  <div key={i} className="mt-4 space-y-3 rounded-lg border p-4 text-sm">
                    <div className="flex items-center justify-between">
                      <div className="font-medium">{d.summary || "New API"}</div>
                      <button className="text-xs text-red-600 underline" onClick={() => setDrafts((ds) => ds.filter((_, j) => j !== i))}>
                        Remove
                      </button>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="grid gap-1">
                        <span className="text-xs text-muted-foreground">Summary</span>
                        <input id={`api-${i}-summary`} className={inputCls} value={d.summary} onChange={(e) => updateDraft(i, { summary: e.target.value })} placeholder="Get refinance offers" />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs text-muted-foreground">API name (camelCase)</span>
                        <input id={`api-${i}-id`} className={inputCls} value={d.operationId} onChange={(e) => updateDraft(i, { operationId: e.target.value })} placeholder="getRefinanceOffers" />
                      </label>
                      <label className="grid gap-1 md:col-span-2">
                        <span className="text-xs text-muted-foreground">Method and path</span>
                        <div className="flex gap-2">
                          <select id={`api-${i}-method`} className={inputCls} value={d.method} onChange={(e) => updateDraft(i, { method: e.target.value })}>
                            {["get", "post", "put", "patch", "delete"].map((m) => (
                              <option key={m} value={m}>{m.toUpperCase()}</option>
                            ))}
                          </select>
                          <input id={`api-${i}-path`} className={inputCls + " flex-1 font-mono"} value={d.path} onChange={(e) => updateDraft(i, { path: e.target.value })} />
                        </div>
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs text-muted-foreground">Request element</span>
                        <select id={`api-${i}-req`} className={inputCls} value={d.requestElement} onChange={(e) => updateDraft(i, { requestElement: e.target.value })}>
                          <option value="">None (no request body)</option>
                          {elements.map((el) => <option key={el} value={el}>{el}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs text-muted-foreground">Response element</span>
                        <select id={`api-${i}-res`} className={inputCls} value={d.responseElement} onChange={(e) => updateDraft(i, { responseElement: e.target.value })}>
                          <option value="">Choose…</option>
                          {elements.map((el) => <option key={el} value={el}>{el}</option>)}
                        </select>
                      </label>
                      <div className="grid gap-1 md:col-span-2">
                        <span className="text-xs text-muted-foreground">Integration categories that can be granted it (none = internal)</span>
                        <div className="flex flex-wrap gap-3">
                          {source.manifest.categories.map((c: any) => (
                            <label key={c.id} className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={d.categories.includes(c.id)}
                                onChange={(e) =>
                                  updateDraft(i, { categories: e.target.checked ? [...d.categories, c.id] : d.categories.filter((x) => x !== c.id) })
                                }
                              />
                              {c.name}
                            </label>
                          ))}
                        </div>
                      </div>
                      {(["request", "response"] as const).map((side) => {
                        const el = side === "request" ? d.requestElement : d.responseElement;
                        const key = side === "request" ? "requestSample" : "responseSample";
                        if (!el) return null;
                        return (
                          <label key={side} className="grid gap-1">
                            <span className="flex items-center justify-between text-xs text-muted-foreground">
                              Sample {side} (XML)
                              <button
                                type="button"
                                className="text-primary underline"
                                onClick={() => updateDraft(i, { [key]: skeletonXml(parsed, el) } as Partial<ApiDraft>)}
                              >
                                Generate from schema
                              </button>
                            </span>
                            <textarea
                              id={`api-${i}-${side}-sample`}
                              className={inputCls + " font-mono text-xs"}
                              rows={8}
                              value={d[key]}
                              onChange={(e) => updateDraft(i, { [key]: e.target.value } as Partial<ApiDraft>)}
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </Panel>
          )}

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
                  <div className="rounded-md border bg-muted/40 p-4">
                    <div className="mb-1 font-medium">Publishing is turned off in this demo</div>
                    <p className="mb-2 text-muted-foreground">
                      The checks above are real. In your setup, <b>Publish</b> connects to MeridianLink's own source control
                      (GitHub, GitLab, Bitbucket or Azure DevOps) and:
                    </p>
                    <ol className="mb-2 list-decimal space-y-1 pl-5 text-muted-foreground">
                      <li>Opens a pull request with the new XSD, the outgoing version kept in history, the sample payloads and any new APIs.</li>
                      <li>Runs the same checks in CI and regenerates the OpenAPI, gateway routes, XML validation rules, API docs and Postman collections.</li>
                      <li>Waits for your team's review. Nothing changes for partners until the pull request is merged.</li>
                      <li>On merge, the gateway and this portal redeploy together, and the schema change report updates under API Reference.</li>
                    </ol>
                    <p className="text-muted-foreground">
                      We ran this end to end during the build (v1.3 was published this way). It's disconnected here so the demo
                      doesn't write to anyone's repository.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button disabled={!report.ok || publishing || !source.publishConfigured} onClick={publish}>
                    {!source.publishConfigured
                      ? "Publish (off in this demo)"
                      : publishing
                      ? "Opening pull request…"
                      : `Publish v${report.version ?? "?"}${drafts.length ? ` with ${drafts.length} new API${drafts.length > 1 ? "s" : ""}` : ""}`}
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
