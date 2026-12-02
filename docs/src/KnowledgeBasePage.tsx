/**
 * Knowledge Base: articles served per reader by the gateway.
 *
 * The list and each article come from GET /portal/docs and
 * GET /portal/docs/{slug}. The gateway returns only the articles MeridianLink
 * enabled for this partner (approval page), with sections for other loan
 * types or for non-competitors already removed. Nothing here is in the
 * public site bundle.
 */
import { useEffect, useState } from "react";
import { Head, Markdown, Spinner } from "zudoku/components";
import { useZudoku } from "zudoku/hooks";
import { findPersona, GATEWAY_URL, previewHeaders, usePartner, usePortalApi } from "./partner-context";

type DocRef = { slug: string; kind?: "article" | "pdf" | "external"; title: string; source?: string; audience?: string; topic?: string };
type Doc = DocRef & { markdown: string; sourceUrl?: string };

const GROUPS = [
  { source: "portal", label: "Partner documentation", hint: "Hosted in the portal" },
  { source: "notion", label: "MeridianLink knowledge base", hint: "Shared from the existing KB" },
];

const currentSlug = () => (typeof window === "undefined" ? "" : decodeURIComponent(window.location.hash.slice(1)));

export function KnowledgeBasePage() {
  const api = usePortalApi();
  const { previewId } = usePartner();
  const persona = findPersona(previewId);
  const [docs, setDocs] = useState<DocRef[] | null>(null);
  const [slug, setSlug] = useState(currentSlug());
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zudoku = useZudoku();
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setSlug(currentSlug());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    setDocs(null);
    setError(null);
    api<{ docs: DocRef[] }>("/portal/docs", { headers: previewHeaders(persona) }).then(
      (r) => setDocs(r.docs),
      (e) => setError(e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewId]);

  const active = docs && (docs.find((d) => d.slug === slug) ?? docs[0]);

  useEffect(() => {
    if (!active) {
      setDoc(null);
      return;
    }
    setDoc(null);
    setPdfUrl(null);
    let objectUrl: string | null = null;
    api<Doc>(`/portal/docs/${encodeURIComponent(active.slug)}`, { headers: previewHeaders(persona) }).then(async (d) => {
      setDoc(d);
      if (d.kind === "pdf") {
        // Fetched with the viewer's login; the gateway checks access first.
        const req = await zudoku.signRequest(
          new Request(`${GATEWAY_URL}/portal/docs/${encodeURIComponent(d.slug)}/file`, { headers: previewHeaders(persona) }),
        );
        const res = await fetch(req);
        if (!res.ok) throw new Error("This document isn't enabled for your account.");
        objectUrl = URL.createObjectURL(await res.blob());
        setPdfUrl(objectUrl);
      }
    }).catch((e) => setError(e.message));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.slug, previewId]);

  return (
    <div className="mx-auto max-w-6xl py-10">
      <Head>
        <title>Knowledge Base</title>
      </Head>
      <h1 className="text-3xl font-bold">Knowledge Base</h1>
      <p className="mb-6 text-muted-foreground">
        {persona
          ? `Previewing ${persona.partnerName}: exactly the articles and sections that partner can read.`
          : "Articles enabled for your account by MeridianLink. Sections follow your loan types."}
      </p>

      {error && <div className="mb-4 text-red-600">{error}</div>}
      {!docs && !error && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> Loading articles…
        </div>
      )}
      {docs && docs.length === 0 && (
        <div className="rounded-md border p-8 text-center text-muted-foreground">
          No articles are enabled for your account yet. MeridianLink enables articles when it approves your access request.
        </div>
      )}

      {docs && docs.length > 0 && (
        <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
          <nav className="space-y-5 text-sm lg:sticky lg:top-36 lg:self-start">
            {GROUPS.map((g) => {
              const items = docs.filter((d) => (d.source ?? "portal") === g.source);
              if (!items.length) return null;
              return (
                <div key={g.source}>
                  <div className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</div>
                  <ul className="space-y-1">
                    {items.map((d) => (
                      <li key={d.slug}>
                        <a
                          href={`#${d.slug}`}
                          className={`block rounded px-2 py-1 ${d.slug === active?.slug ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          {d.title}
                          {d.kind === "pdf" && <span className="ml-1 rounded bg-muted px-1 text-[10px] uppercase">pdf</span>}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
          <article className="min-w-0">
            {!doc ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Spinner /> Loading…
              </div>
            ) : (
              <>
                <h2 className="mb-4 text-2xl font-semibold">{doc.title}</h2>
                {doc.kind === "external" && (
                  <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 px-4 py-3 text-sm">
                    <div>
                      <div className="font-medium">
                        From the MeridianLink knowledge base{doc.audience ? ` · ${doc.audience}` : ""}
                      </div>
                      <div className="text-muted-foreground">
                        Shown here by the gateway because MeridianLink shared it with you. The original stays in the knowledge base
                        (Notion in this demo, Salesforce in production) and isn't copied into the portal.
                      </div>
                    </div>
                    {doc.sourceUrl && (
                      <a
                        className="whitespace-nowrap rounded-full border px-3 py-1 text-sm hover:bg-muted"
                        href={doc.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Redirect option: opens the article in the knowledge base itself, behind its own sign-in (SSO in production)."
                      >
                        Open in knowledge base ↗
                      </a>
                    )}
                  </div>
                )}
                {doc.kind === "pdf" ? (
                  pdfUrl ? (
                    <div className="space-y-2">
                      <a className="text-sm text-primary underline" href={pdfUrl} download={`${doc.slug}.pdf`}>
                        Download PDF
                      </a>
                      <iframe title={doc.title} src={pdfUrl} className="h-[75vh] w-full rounded-md border" />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Spinner /> Loading PDF…
                    </div>
                  )
                ) : (
                  <Markdown className="prose max-w-none dark:prose-invert" content={doc.markdown} />
                )}
              </>
            )}
          </article>
        </div>
      )}
    </div>
  );
}
