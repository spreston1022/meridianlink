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

export interface Reader {
  isAdmin: boolean;
  docs: string[]; // articles this reader may open
  loanTypes: string[];
  competitor: boolean;
}

export const DOC_CATALOG = DOCS.map((d) => ({ slug: d.slug, kind: d.kind, title: d.title, defaults: d.defaults }));
const SLUGS = DOCS.map((d) => d.slug);

/** Articles the default rules allow for a partner profile. */
export function defaultDocs(p: { category: string; loanTypes: string[]; competitor: boolean }): string[] {
  return DOCS.filter((d) => {
    const r = d.defaults;
    if (r.categories.length && !r.categories.includes(p.category)) return false;
    if (r.loanTypes.length && !r.loanTypes.some((l) => p.loanTypes.includes(l))) return false;
    if (r.hideFromCompetitors && p.competitor) return false;
    return true;
  }).map((d) => d.slug);
}

/** Keep only real article slugs. */
export const cleanDocs = (docs: unknown): string[] =>
  Array.isArray(docs) ? [...new Set(docs.map(String))].filter((s) => SLUGS.includes(s)) : [];

/** Stored value: "" means "use the default rules", "none" means explicitly no articles. */
export const encodeDocs = (docs: string[]) => (docs.length ? docs.join(",") : "none");

export function storedDocs(
  stored: string | undefined,
  profile: { category: string; loanTypes: string[]; competitor: boolean },
): string[] {
  if (!stored) return defaultDocs(profile);
  if (stored === "none") return [];
  return stored.split(",").filter((s) => SLUGS.includes(s));
}

export function listFor(reader: Reader) {
  return DOCS.filter((d) => reader.isAdmin || reader.docs.includes(d.slug)).map((d) => ({ slug: d.slug, kind: d.kind, title: d.title }));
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
