/**
 * Knowledge-base access (docs approval).
 *
 * Each article has default visibility rules (category, loan types, hidden
 * from competitors). MeridianLink can override them per partner on the
 * Approvals page, which stores an explicit list in the partner's `docs`
 * metadata. Articles are rendered per reader: sections marked for other loan
 * types, or not for competitors, are removed before they leave the gateway.
 */
import { DOCS, Doc, PDF_FILES } from "./generated/docs";
import { isNotionSlug, KbArticle, kbArticles } from "./notion";

export interface Reader {
  isAdmin: boolean;
  docs: string[]; // articles this reader may open
  loanTypes: string[];
  competitor: boolean;
}

// Articles that live in MeridianLink's existing knowledge base (Notion here,
// Salesforce in production). Refreshed by refreshKb() before any handler that
// reads the catalog; the rest of this module stays synchronous.
let EXTERNAL: KbArticle[] = [];

/** Load the external articles (cached in ./notion). Call at the start of a handler. */
export async function refreshKb() {
  EXTERNAL = await kbArticles();
}

/**
 * Default rules for an external article. Client-facing content is shared with
 * a partner only when MeridianLink ticks it; partner-only content goes to every
 * approved partner, except roadmap content, which competitors never get by default.
 */
const externalDefaults = (a: KbArticle) => ({
  categories: [] as string[],
  loanTypes: [] as string[],
  hideFromCompetitors: a.topic === "Roadmap",
  optIn: a.audience !== "Partner-only",
});

export const docCatalog = () => [
  ...DOCS.map((d) => ({ slug: d.slug, kind: d.kind as string, title: d.title, source: "portal", defaults: d.defaults })),
  ...EXTERNAL.map((a) => ({
    slug: a.slug,
    kind: "external",
    title: a.title,
    source: "notion",
    audience: a.audience,
    topic: a.topic,
    summary: a.summary,
    defaults: externalDefaults(a),
  })),
];
const knownSlug = (s: string) => DOCS.some((d) => d.slug === s) || EXTERNAL.some((a) => a.slug === s);

/** Articles the default rules allow for a partner profile. */
export function defaultDocs(p: { category: string; loanTypes: string[]; competitor: boolean }): string[] {
  const portal = DOCS.filter((d) => {
    const r = d.defaults;
    if (r.categories.length && !r.categories.includes(p.category)) return false;
    if (r.loanTypes.length && !r.loanTypes.some((l) => p.loanTypes.includes(l))) return false;
    if (r.hideFromCompetitors && p.competitor) return false;
    return true;
  }).map((d) => d.slug);
  const external = EXTERNAL.filter((a) => {
    const r = externalDefaults(a);
    return !r.optIn && !(r.hideFromCompetitors && p.competitor);
  }).map((a) => a.slug);
  return [...portal, ...external];
}

/** Keep only real article slugs. */
export const cleanDocs = (docs: unknown): string[] =>
  Array.isArray(docs) ? [...new Set(docs.map(String))].filter((s) => knownSlug(s) || isNotionSlug(s)) : [];

/** Stored value: "" means "use the default rules", "none" means explicitly no articles. */
export const encodeDocs = (docs: string[]) => (docs.length ? docs.join(",") : "none");

export function storedDocs(
  stored: string | undefined,
  profile: { category: string; loanTypes: string[]; competitor: boolean },
): string[] {
  if (!stored) return defaultDocs(profile);
  if (stored === "none") return [];
  // Keep external slugs even if the external KB is briefly unreachable.
  return stored.split(",").filter((s) => knownSlug(s) || isNotionSlug(s));
}

export function listFor(reader: Reader) {
  return [
    ...DOCS.filter((d) => reader.isAdmin || reader.docs.includes(d.slug)).map((d) => ({
      slug: d.slug,
      kind: d.kind as string,
      title: d.title,
      source: "portal",
    })),
    ...EXTERNAL.filter((a) => reader.isAdmin || reader.docs.includes(a.slug)).map((a) => ({
      slug: a.slug,
      kind: "external",
      title: a.title,
      source: "notion",
      audience: a.audience,
      topic: a.topic,
    })),
  ];
}

/** An external article this reader may open, or null. */
export function externalFor(slug: string, reader: Reader): KbArticle | null {
  const a = EXTERNAL.find((x) => x.slug === slug);
  if (!a) return null;
  return reader.isAdmin || reader.docs.includes(slug) ? a : null;
}

/** Markdown for one article as this reader sees it, or null if not allowed. */
export function renderFor(
  slug: string,
  reader: Reader,
): { slug: string; kind: Doc["kind"]; title: string; markdown: string } | null {
  const doc: Doc | undefined = DOCS.find((d) => d.slug === slug);
  if (!doc) return null;
  if (!reader.isAdmin && !reader.docs.includes(slug)) return null;
  if (doc.kind === "pdf") return { slug: doc.slug, kind: doc.kind, title: doc.title, markdown: "" };

  const parts = doc.blocks.flatMap((b) => {
    if (reader.isAdmin) {
      // Staff see every section, labelled with who it's for.
      const who = [b.loanTypes && `loan types ${b.loanTypes.join("/")}`, b.notCompetitor && "non-competitors"].filter(Boolean);
      return who.length ? [`> **Visible to:** ${who.join(", ")}\n\n${b.text}`] : [b.text];
    }
    if (b.loanTypes && !b.loanTypes.some((l) => reader.loanTypes.includes(l))) return [];
    if (b.notCompetitor && reader.competitor) return [];
    return [b.text];
  });
  return { slug: doc.slug, kind: doc.kind, title: doc.title, markdown: parts.join("\n\n") };
}

/** PDF bytes for this reader, or null if not allowed. */
export function pdfFor(slug: string, reader: Reader): Uint8Array | null {
  const doc = DOCS.find((d) => d.slug === slug && d.kind === "pdf");
  if (!doc || !PDF_FILES[slug]) return null;
  if (!reader.isAdmin && !reader.docs.includes(slug)) return null;
  return Uint8Array.from(atob(PDF_FILES[slug]), (c) => c.charCodeAt(0));
}
