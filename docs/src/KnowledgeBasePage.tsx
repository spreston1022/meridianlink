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
import { findPersona, previewHeaders, usePartner, usePortalApi } from "./partner-context";

type DocRef = { slug: string; title: string };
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
    api<Doc>(`/portal/docs/${encodeURIComponent(active.slug)}`, { headers: previewHeaders(persona) }).then(setDoc, (e) =>
      setError(e.message),
    );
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
                <Markdown className="prose max-w-none dark:prose-invert" content={doc.markdown} />
              </>
            )}
          </article>
        </div>
      )}
    </div>
  );
}
