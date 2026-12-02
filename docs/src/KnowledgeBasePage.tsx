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

type DocRef = { slug: string; kind?: "article" | "pdf"; title: string };
type Doc = DocRef & { markdown: string };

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
          <nav className="text-sm lg:sticky lg:top-24 lg:self-start">
            <ul className="space-y-1">
              {docs.map((d) => (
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
          </nav>
          <article className="min-w-0">
            {!doc ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Spinner /> Loading…
              </div>
            ) : (
              <>
                <h2 className="mb-4 text-2xl font-semibold">{doc.title}</h2>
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
