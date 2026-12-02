/**
 * Notion as the stand-in for MeridianLink's existing systems (Salesforce
 * knowledge base, Jira / Salesforce cases).
 *
 * Two databases under the demo page, found by title so no IDs need to be
 * configured:
 *   "Partner KB"       existing articles (Audience: Client-facing | Partner-only)
 *   "Partner Support"  tickets created from the portal
 *
 * The gateway holds the only credential (ML_NOTION_TOKEN). Partners never
 * talk to Notion: the gateway decides who may read which article and whose
 * tickets they may see, then reads or writes Notion on their behalf.
 * Swapping Notion for Salesforce or Jira means replacing this file.
 */
import { environment } from "@zuplo/runtime";

const API = "https://api.notion.com/v1";
const VERSION = "2022-06-28";
const KB_TITLE = "Partner KB";
const SUPPORT_TITLE = "Partner Support";

export const notionConfigured = () => !!environment.ML_NOTION_TOKEN;

async function notion(path: string, init: RequestInit = {}) {
  const token = environment.ML_NOTION_TOKEN;
  if (!token) throw new Error("Notion isn't connected: ML_NOTION_TOKEN is not set.");
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "notion-version": VERSION,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Notion returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as any;
}

const plain = (rich: any[] | undefined) => (rich ?? []).map((t) => t.plain_text ?? "").join("");
const compact = (id: string) => id.replace(/-/g, "");

// ---------------------------------------------------------------------------
// Database discovery (cached per isolate)
// ---------------------------------------------------------------------------
let dbCache: { at: number; ids: Record<string, string> } | null = null;

async function databaseId(title: string): Promise<string> {
  if (!dbCache || Date.now() - dbCache.at > 10 * 60_000 || !dbCache.ids[title]) {
    const r = await notion("/search", {
      method: "POST",
      body: JSON.stringify({ filter: { property: "object", value: "database" }, page_size: 50 }),
    });
    const ids: Record<string, string> = {};
    for (const db of r.results ?? []) {
      const t = plain(db.title).trim();
      if (t && !ids[t] && !db.archived && !db.in_trash) ids[t] = db.id;
    }
    dbCache = { at: Date.now(), ids };
  }
  const id = dbCache.ids[title];
  if (!id) throw new Error(`Notion database "${title}" isn't shared with the MeridianLink Portal connection.`);
  return id;
}

// ---------------------------------------------------------------------------
// Knowledge base
// ---------------------------------------------------------------------------
export interface KbArticle {
  slug: string; // "notion-<page id>"
  pageId: string;
  title: string;
  audience: string; // Client-facing | Partner-only
  topic: string;
  summary: string;
  url: string;
}

export const notionSlug = (pageId: string) => `notion-${compact(pageId)}`;
export const isNotionSlug = (slug: string) => /^notion-[0-9a-f]{32}$/.test(slug);

let kbCache: { at: number; articles: KbArticle[] } | null = null;

/** Articles in the Partner KB database. Cached for a minute; never throws (returns the last good list). */
export async function kbArticles(): Promise<KbArticle[]> {
  if (!notionConfigured()) return [];
  if (kbCache && Date.now() - kbCache.at < 60_000) return kbCache.articles;
  try {
    const db = await databaseId(KB_TITLE);
    const r = await notion(`/databases/${db}/query`, {
      method: "POST",
      body: JSON.stringify({ page_size: 100, sorts: [{ timestamp: "created_time", direction: "ascending" }] }),
    });
    const articles: KbArticle[] = (r.results ?? []).map((p: any) => {
      const props = p.properties ?? {};
      const titleProp = Object.values(props).find((v: any) => v.type === "title") as any;
      return {
        slug: notionSlug(p.id),
        pageId: p.id,
        title: plain(titleProp?.title) || "Untitled",
        audience: props.Audience?.select?.name ?? "",
        topic: props.Topic?.select?.name ?? "",
        summary: plain(props.Summary?.rich_text),
        url: p.url,
      };
    });
    kbCache = { at: Date.now(), articles };
  } catch (e) {
    console.error("ml.notion.kb_failed", String(e));
    if (!kbCache) kbCache = { at: Date.now() - 50_000, articles: [] }; // retry in ~10s
  }
  return kbCache.articles;
}

async function children(blockId: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const r = await notion(`/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    out.push(...(r.results ?? []));
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

const md = (rich: any[] | undefined) =>
  (rich ?? [])
    .map((t: any) => {
      let s: string = t.plain_text ?? "";
      if (!s) return "";
      const a = t.annotations ?? {};
      if (a.code) s = `\`${s}\``;
      if (a.bold) s = `**${s}**`;
      if (a.italic) s = `_${s}_`;
      if (t.href) s = `[${s}](${t.href})`;
      return s;
    })
    .join("");

/** One Notion page as Markdown (the block types an article uses). */
export async function articleMarkdown(pageId: string): Promise<string> {
  const blocks = await children(pageId);
  const lines: string[] = [];
  let n = 0;
  for (const b of blocks) {
    const v = b[b.type] ?? {};
    if (b.type !== "numbered_list_item") n = 0;
    switch (b.type) {
      case "heading_1":
        lines.push(`## ${md(v.rich_text)}`);
        break;
      case "heading_2":
        lines.push(`## ${md(v.rich_text)}`);
        break;
      case "heading_3":
        lines.push(`### ${md(v.rich_text)}`);
        break;
      case "bulleted_list_item":
        lines.push(`- ${md(v.rich_text)}`);
        break;
      case "numbered_list_item":
        lines.push(`${++n}. ${md(v.rich_text)}`);
        break;
      case "to_do":
        lines.push(`- [${v.checked ? "x" : " "}] ${md(v.rich_text)}`);
        break;
      case "quote":
      case "callout":
        lines.push(`> ${md(v.rich_text)}`);
        break;
      case "code":
        lines.push("```" + (v.language ?? "") + "\n" + plain(v.rich_text) + "\n```");
        break;
      case "divider":
        lines.push("---");
        break;
      case "table": {
        const rows = await children(b.id);
        const cells = rows.map((r: any) => (r.table_row?.cells ?? []).map((c: any[]) => md(c).replace(/\|/g, "\\|")));
        if (cells.length) {
          lines.push(
            [
              `| ${cells[0].join(" | ")} |`,
              `| ${cells[0].map(() => "---").join(" | ")} |`,
              ...cells.slice(1).map((c: string[]) => `| ${c.join(" | ")} |`),
            ].join("\n"),
          );
        }
        break;
      }
      case "paragraph":
        lines.push(md(v.rich_text));
        break;
      default:
        break;
    }
  }
  // Keep list items together; separate everything else with a blank line.
  return lines
    .reduce((acc: string[], line, i) => {
      const list = /^(-|\d+\.) /.test(line);
      const prevList = i > 0 && /^(-|\d+\.) /.test(lines[i - 1]);
      acc.push(list && prevList ? `\n${line}` : `${i ? "\n\n" : ""}${line}`);
      return acc;
    }, [])
    .join("");
}

// ---------------------------------------------------------------------------
// Support tickets
// ---------------------------------------------------------------------------
export interface Ticket {
  id: string;
  number: string;
  subject: string;
  partnerId: string;
  partner: string;
  severity: string;
  status: string;
  description: string;
  createdAt: string;
  url: string;
}

function toTicket(p: any): Ticket {
  const props = p.properties ?? {};
  const titleProp = Object.values(props).find((v: any) => v.type === "title") as any;
  return {
    id: p.id,
    number: `SUP-${compact(p.id).slice(0, 6).toUpperCase()}`,
    subject: plain(titleProp?.title),
    partnerId: plain(props["Partner ID"]?.rich_text),
    partner: plain(props.Partner?.rich_text),
    severity: props.Severity?.select?.name ?? "",
    status: props.Status?.status?.name ?? props.Status?.select?.name ?? "",
    description: plain(props.Description?.rich_text),
    createdAt: p.created_time,
    url: p.url,
  };
}

/** Tickets for these partners (consumer IDs), or every ticket when partnerIds is null (staff). */
export async function listTickets(partnerIds: string[] | null): Promise<Ticket[]> {
  const db = await databaseId(SUPPORT_TITLE);
  if (partnerIds && partnerIds.length === 0) return [];
  const filter = partnerIds
    ? partnerIds.length === 1
      ? { property: "Partner ID", rich_text: { equals: partnerIds[0] } }
      : { or: partnerIds.map((id) => ({ property: "Partner ID", rich_text: { equals: id } })) }
    : undefined;
  const r = await notion(`/databases/${db}/query`, {
    method: "POST",
    body: JSON.stringify({
      page_size: 50,
      ...(filter ? { filter } : {}),
      sorts: [{ timestamp: "created_time", direction: "descending" }],
    }),
  });
  // Defence in depth: never return another partner's ticket even if the filter misbehaves.
  return (r.results ?? []).map(toTicket).filter((t: Ticket) => !partnerIds || partnerIds.includes(t.partnerId));
}

export async function createTicket(t: {
  subject: string;
  partnerId: string;
  partner: string;
  severity: "Low" | "Medium" | "High";
  description: string;
  requestedBy: string;
}): Promise<Ticket> {
  const db = await databaseId(SUPPORT_TITLE);
  const schema = await notion(`/databases/${db}`);
  const titleName = Object.entries(schema.properties ?? {}).find(([, v]: any) => v.type === "title")?.[0] ?? "Name";
  const text = (s: string) => [{ type: "text", text: { content: s.slice(0, 1900) } }];
  const page = await notion("/pages", {
    method: "POST",
    body: JSON.stringify({
      parent: { database_id: db },
      properties: {
        [titleName]: { title: text(t.subject) },
        "Partner ID": { rich_text: text(t.partnerId) },
        Partner: { rich_text: text(t.partner) },
        Severity: { select: { name: t.severity } },
        Description: { rich_text: text(t.description) },
      },
      children: [
        { object: "block", type: "paragraph", paragraph: { rich_text: text(t.description) } },
        {
          object: "block",
          type: "paragraph",
          paragraph: { rich_text: text(`Opened from the MeridianLink partner portal by ${t.requestedBy}.`) },
        },
      ],
    }),
  });
  return toTicket(page);
}
