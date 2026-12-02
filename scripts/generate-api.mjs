#!/usr/bin/env node
/**
 * XSD + sample payloads  ->  OpenAPI, docs, Postman, runtime rules.
 *
 * MeridianLink keeps its Consumer APIs described as XSD + sample XML, not
 * OpenAPI. Rather than asking the team to hand-maintain OpenAPI, this script
 * treats the XSD as the single source of truth and generates everything else:
 *
 *   config/routes.oas.json                 gateway routes (+ policies, categories)
 *   docs/apis/<category>.oas.json          category-filtered API reference w/ try-it
 *   docs/apis/all.oas.json                 full catalog (MeridianLink staff only)
 *   docs/public/postman/<category>.json    Postman collection per category
 *   modules/generated/catalog.ts           runtime validation rules (required/deprecated)
 *   docs/pages/validation/schema-changes.mdx  XSD diff vs. previous release
 *
 * Run: npm run generate   (also runs in CI on every change to /schemas)
 */
import { XMLParser } from "fast-xml-parser";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMAS = path.join(ROOT, "api-source");
const manifest = JSON.parse(
  fs.readFileSync(path.join(SCHEMAS, "service-manifest.json"), "utf8"),
);

// ---------------------------------------------------------------------------
// XSD parsing
// ---------------------------------------------------------------------------

const ARRAY_TAGS = new Set([
  "element",
  "attribute",
  "enumeration",
  "complexType",
  "simpleType",
  "sequence",
  "choice",
  "all",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => ARRAY_TAGS.has(name),
});

function loadXsd(file) {
  const doc = parser.parse(fs.readFileSync(path.join(SCHEMAS, file), "utf8"));
  const schema = doc.schema;
  const named = (list) =>
    Object.fromEntries((list ?? []).map((n) => [n["@_name"], n]));
  return {
    version: schema["@_version"],
    namespace: schema["@_targetNamespace"],
    simpleTypes: named(schema.simpleType),
    complexTypes: named(schema.complexType),
    elements: named(schema.element),
  };
}

const text = (v) =>
  v == null ? undefined : typeof v === "object" ? v["#text"] : String(v);
const docOf = (node) => text(node?.annotation?.documentation)?.trim();
const isDeprecated = (node) =>
  String(node?.annotation?.appinfo?.deprecated ?? "") === "true";
const localName = (t) => (t ?? "").split(":").pop();

const BUILTINS = {
  string: { type: "string" },
  normalizedString: { type: "string" },
  token: { type: "string" },
  anyURI: { type: "string", format: "uri" },
  decimal: { type: "number" },
  double: { type: "number" },
  float: { type: "number" },
  int: { type: "integer", format: "int32" },
  integer: { type: "integer" },
  long: { type: "integer", format: "int64" },
  boolean: { type: "boolean" },
  date: { type: "string", format: "date" },
  dateTime: { type: "string", format: "date-time" },
};

// ---------------------------------------------------------------------------
// XSD -> JSON Schema (OpenAPI 3.1) with xml annotations
// ---------------------------------------------------------------------------

function simpleTypeToSchema(st, xsd) {
  const r = st.restriction ?? {};
  const base = typeRefToSchema(r["@_base"], xsd);
  const out = { ...base };
  const enums = (r.enumeration ?? []).map((e) => e["@_value"]);
  if (enums.length) {
    out.enum = enums;
    const descs = Object.fromEntries(
      (r.enumeration ?? [])
        .filter((e) => docOf(e))
        .map((e) => [e["@_value"], docOf(e)]),
    );
    if (Object.keys(descs).length) out["x-enum-descriptions"] = descs;
  }
  if (r.pattern) out.pattern = `^${text(r.pattern["@_value"] ?? r.pattern)}$`;
  if (r.minInclusive) out.minimum = Number(r.minInclusive["@_value"]);
  if (r.maxInclusive) out.maximum = Number(r.maxInclusive["@_value"]);
  if (r.minLength) out.minLength = Number(r.minLength["@_value"]);
  if (r.maxLength) out.maxLength = Number(r.maxLength["@_value"]);
  const d = docOf(st);
  if (d) out.description = d;
  return out;
}

function typeRefToSchema(typeRef, xsd) {
  const name = localName(typeRef);
  if (BUILTINS[name] && !xsd.simpleTypes[name] && !xsd.complexTypes[name])
    return { ...BUILTINS[name] };
  if (xsd.complexTypes[name]) return { $ref: `#/components/schemas/${name}` };
  if (xsd.simpleTypes[name]) return simpleTypeToSchema(xsd.simpleTypes[name], xsd);
  return { type: "string" };
}

function complexTypeToSchema(ct, xsd) {
  const props = {};
  const required = [];
  const groups = [...(ct.sequence ?? []), ...(ct.all ?? []), ...(ct.choice ?? [])];
  for (const g of groups) {
    for (const el of g.element ?? []) {
      const name = el["@_name"];
      let s = elementTypeSchema(el, xsd);
      const max = el["@_maxOccurs"];
      if (max === "unbounded" || Number(max) > 1) {
        s = { type: "array", items: { ...s, xml: { name } }, xml: { wrapped: false } };
      }
      const d = docOf(el);
      if (d) s.description = d;
      if (isDeprecated(el)) s.deprecated = true;
      props[name] = s;
      if (el["@_minOccurs"] !== "0" && !ct.choice?.includes(g)) required.push(name);
    }
  }
  for (const a of ct.attribute ?? []) {
    const name = a["@_name"];
    props[name] = { ...typeRefToSchema(a["@_type"], xsd), xml: { attribute: true } };
    if (a["@_use"] === "required") required.push(name);
  }
  const out = { type: "object", properties: props };
  if (required.length) out.required = required;
  const d = docOf(ct);
  if (d) out.description = d;
  return out;
}

function elementTypeSchema(el, xsd) {
  if (el.complexType) return complexTypeToSchema(el.complexType[0], xsd);
  if (el.simpleType) return simpleTypeToSchema(el.simpleType[0], xsd);
  return typeRefToSchema(el["@_type"], xsd);
}

function buildComponents(xsd) {
  const schemas = {};
  for (const [name, ct] of Object.entries(xsd.complexTypes))
    schemas[name] = complexTypeToSchema(ct, xsd);
  for (const [name, el] of Object.entries(xsd.elements)) {
    const s = elementTypeSchema(el, xsd);
    s.xml = { name, namespace: xsd.namespace };
    const d = docOf(el);
    if (d) s.description = d;
    schemas[name] = s;
  }
  return schemas;
}

// ---------------------------------------------------------------------------
// Flatten an XSD element tree -> path list (validation rules + diffing)
// ---------------------------------------------------------------------------

function flatten(xsd, rootName) {
  const out = {};
  const walk = (node, prefix, depth, ancestorsRequired) => {
    if (depth > 8) return;
    const ct = node.complexType?.[0] ?? xsd.complexTypes[localName(node["@_type"])];
    if (!ct) return;
    for (const a of ct.attribute ?? []) {
      out[`${prefix}/@${a["@_name"]}`] = {
        type: localName(a["@_type"]),
        required: ancestorsRequired && a["@_use"] === "required",
        deprecated: false,
      };
    }
    for (const g of [...(ct.sequence ?? []), ...(ct.all ?? []), ...(ct.choice ?? [])]) {
      for (const el of g.element ?? []) {
        const p = `${prefix}/${el["@_name"]}`;
        const req = ancestorsRequired && el["@_minOccurs"] !== "0";
        const st = el.simpleType?.[0] ?? xsd.simpleTypes[localName(el["@_type"])];
        out[p] = {
          type: el["@_type"] ? localName(el["@_type"]) : el.complexType ? "(inline)" : "(inline enum)",
          required: req,
          repeating: el["@_maxOccurs"] === "unbounded",
          deprecated: isDeprecated(el),
          enum: st?.restriction?.enumeration?.map((e) => e["@_value"]),
        };
        walk(el, p, depth + 1, req);
      }
    }
  };
  walk(xsd.elements[rootName], rootName, 0, true);
  return out;
}

// ---------------------------------------------------------------------------
// Build OpenAPI
// ---------------------------------------------------------------------------

const xsd = loadXsd(manifest.xsd);
const components = buildComponents(xsd);
const readSample = (p) => (p ? fs.readFileSync(path.join(SCHEMAS, p), "utf8").trim() : undefined);
const catById = Object.fromEntries(manifest.categories.map((c) => [c.id, c]));

const PROBLEM = {
  "application/problem+json": {
    schema: {
      type: "object",
      properties: {
        type: { type: "string" },
        title: { type: "string" },
        status: { type: "integer" },
        detail: { type: "string" },
        instance: { type: "string" },
      },
    },
  },
};

function buildOperation(op, ctx = {}) {
  const exampleLoanType = ctx.loanType ?? "VL";
  const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
    name: m[1],
    in: "path",
    required: true,
    schema: { type: "string" },
    example: m[1] === "lenderId" ? "LND-ACME-SANDBOX" : `APP-${exampleLoanType}-20261201-0042`,
    description:
      m[1] === "lenderId"
        ? "Lender identifier. Must match the lender your API key was provisioned for. Calls for any other lender are rejected."
        : "Application identifier returned when the application was submitted.",
  }));
  params.push({
    name: "X-ML-Schema-Version",
    in: "header",
    required: false,
    schema: { type: "string", example: xsd.version },
    description: `Schema version your integration was built against. Current version is ${xsd.version}; mismatches are flagged in the response.`,
  });

  const cats = op.categories.map((c) => catById[c]);
  const loanTypes = [...new Set(cats.flatMap((c) => c.loanTypes))];
  const description = [
    docOf(xsd.elements[op.request?.element]) ?? docOf(xsd.elements[op.response.element]) ?? "",
    "",
    cats.length
      ? `**Integration categories:** ${cats.map((c) => c.name).join(", ")}`
      : "**Integration categories:** _none: internal only. Calls from any partner are blocked and alerted._",
    loanTypes.length ? `**Loan types:** ${loanTypes.join(", ")}` : "",
    "",
    `_Generated from \`${manifest.xsd}\` v${xsd.version}${op.request ? ` · request root \`${op.request.element}\`` : ""} · response root \`${op.response.element}\`._`,
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  const status = String(op.response.status ?? 200);
  const operation = {
    operationId: op.operationId,
    summary: op.summary,
    description,
    tags: [op.tag],
    parameters: params,
    "x-ml-categories": op.categories,
    "x-ml-loan-types": loanTypes,
    responses: {
      [status]: {
        description: op.summary.replace(/^\w+/, (w) => w) + " response",
        content: {
          "application/xml": {
            schema: { $ref: `#/components/schemas/${op.response.element}` },
            example: readSample(op.response.sample),
          },
        },
      },
      400: { description: "Request failed XSD validation", content: PROBLEM },
      401: { description: "Missing or invalid API key", content: PROBLEM },
      403: { description: "Endpoint, lender or loan type is outside your entitlements", content: PROBLEM },
      429: { description: "Rate limit for your access tier exceeded", content: PROBLEM },
    },
    security: [{ ApiKeyAuth: [] }],
    "x-zuplo-route": {
      label: op.summary,
      corsPolicy: "anything-goes",
      handler: {
        export: "default",
        module: "$import(./modules/mock-consumer-api)",
        options: {},
      },
      policies: {
        inbound: [
          "partner-api-key-auth",
          "partner-entitlements",
          "tier-rate-limit",
          ...(op.request ? ["xsd-request-validation"] : []),
        ],
        outbound: ["loan-type-guard"],
      },
    },
  };
  if (op.request) {
    operation.requestBody = {
      required: true,
      content: {
        "application/xml": {
          schema: { $ref: `#/components/schemas/${op.request.element}` },
          example: readSample(op.request.sample),
        },
      },
    };
  }
  return operation;
}

function buildSpec(ops, { title, description, loanType }) {
  const paths = {};
  for (const op of ops) {
    paths[op.path] ??= {};
    paths[op.path][op.method] = buildOperation(op, { loanType });
  }
  const spec = {
    openapi: "3.1.0",
    info: { title, version: xsd.version, description },
    servers: [{ url: process.env.GATEWAY_URL ?? "http://localhost:9000" }],
    tags: [...new Set(ops.map((o) => o.tag))].map((name) => ({ name })),
    paths,
    components: {
      schemas: components,
      securitySchemes: {
        ApiKeyAuth: {
          type: "http",
          scheme: "bearer",
          description: "Lender-scoped API key issued after MeridianLink approves your access request.",
        },
      },
    },
  };
  return pruneComponents(spec);
}

/** Drop schemas not reachable from the included operations (no leaking internal types). */
function pruneComponents(spec) {
  const used = new Set();
  const visit = (v) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (v && typeof v === "object") {
      if (typeof v.$ref === "string" && v.$ref.startsWith("#/components/schemas/")) {
        const n = v.$ref.split("/").pop();
        if (!used.has(n)) {
          used.add(n);
          visit(spec.components.schemas[n]);
        }
      }
      Object.values(v).forEach(visit);
    }
  };
  visit(spec.paths);
  spec.components.schemas = Object.fromEntries(
    Object.entries(spec.components.schemas).filter(([n]) => used.has(n)),
  );
  return spec;
}

// ---------------------------------------------------------------------------
// Postman
// ---------------------------------------------------------------------------

function buildPostman(cat, ops) {
  return {
    info: {
      name: `MeridianLink Consumer API: ${cat.name}`,
      description: `${cat.description}\n\nGenerated from ${manifest.xsd} v${xsd.version}. Set {{apiKey}} and {{lenderId}} from the Partner Portal.`,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: { type: "bearer", bearer: [{ key: "token", value: "{{apiKey}}", type: "string" }] },
    variable: [
      { key: "baseUrl", value: process.env.GATEWAY_URL ?? "http://localhost:9000" },
      { key: "apiKey", value: "" },
      { key: "lenderId", value: "LND-ACME-SANDBOX" },
      { key: "applicationId", value: `APP-${cat.loanTypes[0]}-20261201-0042` },
    ],
    item: ops.map((op) => {
      const segs = op.path.split("/").filter(Boolean).map((s) => s.replace(/^\{(\w+)\}$/, "{{$1}}"));
      const request = {
        method: op.method.toUpperCase(),
        header: [
          { key: "Accept", value: "application/xml" },
          { key: "X-ML-Schema-Version", value: xsd.version },
          ...(op.request ? [{ key: "Content-Type", value: "application/xml" }] : []),
        ],
        url: { raw: `{{baseUrl}}/${segs.join("/")}`, host: ["{{baseUrl}}"], path: segs },
      };
      if (op.request)
        request.body = { mode: "raw", raw: readSample(op.request.sample), options: { raw: { language: "xml" } } };
      return {
        name: op.summary,
        request,
        response: [
          {
            name: "Sample response",
            originalRequest: request,
            code: op.response.status ?? 200,
            header: [{ key: "Content-Type", value: "application/xml" }],
            body: readSample(op.response.sample),
          },
        ],
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Runtime catalog (validation rules) for the gateway
// ---------------------------------------------------------------------------

function buildCatalog() {
  const ops = {};
  for (const op of manifest.operations) {
    const rule = {
      categories: op.categories,
      responseStatus: op.response.status ?? 200,
      responseSample: readSample(op.response.sample),
    };
    if (op.request) {
      const flat = flatten(xsd, op.request.element);
      rule.request = {
        root: op.request.element,
        requiredElements: Object.entries(flat)
          .filter(([p, d]) => d.required && !p.includes("/@"))
          .map(([p]) => p),
        deprecatedElements: Object.entries(flat)
          .filter(([, d]) => d.deprecated)
          .map(([p]) => p),
      };
    }
    ops[op.operationId] = rule;
  }
  return `// AUTO-GENERATED by scripts/generate-api.mjs from api-source/${manifest.xsd}. Do not edit.
export const SCHEMA_VERSION = ${JSON.stringify(xsd.version)};
export const CATEGORIES = ${JSON.stringify(manifest.categories, null, 2)} as const;

export interface OperationRule {
  categories: string[];
  responseStatus: number;
  responseSample?: string;
  request?: { root: string; requiredElements: string[]; deprecatedElements: string[] };
}

export const OPERATIONS: Record<string, OperationRule> = ${JSON.stringify(ops, null, 2)};
`;
}

// ---------------------------------------------------------------------------
// XSD change report
// ---------------------------------------------------------------------------

function buildDiff() {
  if (!manifest.previousXsd) return null;
  const prev = loadXsd(manifest.previousXsd);
  const rows = [];
  const roots = new Set([...Object.keys(xsd.elements), ...Object.keys(prev.elements)]);
  for (const root of [...roots].sort()) {
    if (!prev.elements[root]) {
      rows.push(["Added", `\`${root}\``, "New root element"]);
      continue;
    }
    if (!xsd.elements[root]) {
      rows.push(["Removed", `\`${root}\``, "Root element removed"]);
      continue;
    }
    const a = flatten(prev, root);
    const b = flatten(xsd, root);
    for (const p of Object.keys(b)) {
      if (!a[p]) rows.push(["Added", `\`${p}\``, b[p].required ? "**Required**, breaking for existing callers" : "Optional"]);
      else {
        if (a[p].type !== b[p].type) rows.push(["Changed", `\`${p}\``, `Type \`${a[p].type}\` → \`${b[p].type}\``]);
        const ae = (a[p].enum ?? []).join(","), be = (b[p].enum ?? []).join(",");
        if (ae !== be) {
          const added = (b[p].enum ?? []).filter((v) => !(a[p].enum ?? []).includes(v));
          const removed = (a[p].enum ?? []).filter((v) => !(b[p].enum ?? []).includes(v));
          rows.push(["Changed", `\`${p}\``, [added.length && `Enum values added: ${added.join(", ")}`, removed.length && `removed: ${removed.join(", ")}`].filter(Boolean).join("; ")]);
        }
        if (!a[p].deprecated && b[p].deprecated) rows.push(["Deprecated", `\`${p}\``, "Marked deprecated; the gateway now returns a deprecation warning when it's sent"]);
        if (a[p].required !== b[p].required) rows.push(["Changed", `\`${p}\``, b[p].required ? "Now required" : "Now optional"]);
      }
    }
    for (const p of Object.keys(a)) if (!b[p]) rows.push(["Removed", `\`${p}\``, "Removed, breaking"]);
  }
  const badge = { Added: "🟢", Changed: "🟡", Deprecated: "🟠", Removed: "🔴" };
  return `---
title: Schema changes ${prev.version} → ${xsd.version}
sidebar_label: XSD change report
---

{/* AUTO-GENERATED by scripts/generate-api.mjs. Do not edit. */}

This report is generated automatically by comparing \`${manifest.previousXsd}\` (v${prev.version})
with \`${manifest.xsd}\` (v${xsd.version}) every time the schema changes. Partners see it as soon as
the new schema is published, with no manual release notes needed.

| | Change | Element | Details |
|---|---|---|---|
${rows.map(([k, el, d]) => `| ${badge[k]} | ${k} | ${el} | ${d} |`).join("\n")}

:::tip{title="Runtime checks"}
The gateway checks every request against v${xsd.version}. Sending a deprecated element returns an
\`X-ML-Deprecation-Warning\` header, and sending an older \`X-ML-Schema-Version\` returns an
\`X-ML-Version-Mismatch\` header, so partners see these in the request viewer without reading release notes.
:::
`;
}

// ---------------------------------------------------------------------------
// Knowledge-base articles (api-source/docs/*.md) -> gateway module
// ---------------------------------------------------------------------------
// Articles are served per partner by the gateway, never bundled into the
// public portal. Frontmatter holds the default visibility rules; sections
// wrapped in <!-- only loanTypes=VL --> ... <!-- /only --> or
// <!-- only notCompetitor --> ... <!-- /only --> are filtered per reader.

function parseList(v) {
  const m = /^\[(.*)\]$/.exec(v.trim());
  return m ? m[1].split(",").map((x) => x.trim()).filter(Boolean) : [];
}

function buildDocs() {
  const dir = path.join(ROOT, "api-source/docs");
  const docs = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const raw = fs.readFileSync(path.join(dir, f), "utf8");
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(raw);
      if (!fm) throw new Error(`${f}: missing frontmatter`);
      const meta = {};
      for (const line of fm[1].split("\n")) {
        const m = /^(\w+):\s*(.*)$/.exec(line);
        if (m) meta[m[1]] = m[2].trim();
      }
      const body = raw.slice(fm[0].length);
      const blocks = [];
      const re = /<!-- only ([^>]*?) -->([\s\S]*?)<!-- \/only -->/g;
      let last = 0;
      for (let m; (m = re.exec(body)); ) {
        if (m.index > last) blocks.push({ text: body.slice(last, m.index).trim() });
        const cond = m[1].trim();
        const block = { text: m[2].trim() };
        const lt = /loanTypes=([\w,]+)/.exec(cond);
        if (lt) block.loanTypes = lt[1].split(",");
        if (/notCompetitor/.test(cond)) block.notCompetitor = true;
        blocks.push(block);
        last = m.index + m[0].length;
      }
      if (last < body.length) blocks.push({ text: body.slice(last).trim() });
      return {
        slug: f.replace(/\.md$/, ""),
        kind: "article",
        title: meta.title,
        order: Number(meta.order ?? 99),
        defaults: {
          categories: parseList(meta.categories ?? "[]"),
          loanTypes: parseList(meta.loanTypes ?? "[]"),
          hideFromCompetitors: meta.hideFromCompetitors === "true",
        },
        blocks: blocks.filter((b) => b.text),
      };
    })
    .concat(
      // PDFs: <slug>.pdf plus <slug>.pdf.json with the same rules. Bundled
      // into the gateway for the POC; production would read them from
      // private object storage after the same access check.
      fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".pdf"))
        .map((f) => {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, f + ".json"), "utf8"));
          return {
            slug: f.replace(/\.pdf$/, ""),
            kind: "pdf",
            title: meta.title,
            order: Number(meta.order ?? 99),
            defaults: {
              categories: meta.categories ?? [],
              loanTypes: meta.loanTypes ?? [],
              hideFromCompetitors: !!meta.hideFromCompetitors,
            },
            blocks: [],
          };
        }),
    )
    .sort((a, b) => a.order - b.order);
  const pdfs = Object.fromEntries(
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".pdf"))
      .map((f) => [f.replace(/\.pdf$/, ""), fs.readFileSync(path.join(dir, f)).toString("base64")]),
  );
  return `// AUTO-GENERATED by scripts/generate-api.mjs from api-source/docs. Do not edit.
export interface DocBlock { text: string; loanTypes?: string[]; notCompetitor?: boolean }
export interface Doc {
  slug: string;
  kind: "article" | "pdf";
  title: string;
  order: number;
  defaults: { categories: string[]; loanTypes: string[]; hideFromCompetitors: boolean };
  blocks: DocBlock[];
}
export const DOCS: Doc[] = ${JSON.stringify(docs, null, 2)};
/** PDF files (base64) by slug. */
export const PDF_FILES: Record<string, string> = ${JSON.stringify(pdfs)};
`;
}

// ---------------------------------------------------------------------------
// Write outputs
// ---------------------------------------------------------------------------

const write = (rel, content) => {
  const p = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
  console.log("  wrote", rel);
};

console.log(`Generating from ${manifest.xsd} v${xsd.version} (${manifest.operations.length} operations)`);

// Gateway: every operation (including internal ones, so they're blocked + logged, not 404).
write(
  "config/routes.oas.json",
  buildSpec(manifest.operations, { title: manifest.title, description: manifest.description }),
);

// Postman starter collections per category (request templates only, no secrets).
for (const cat of manifest.categories) {
  const ops = manifest.operations.filter((o) => o.categories.includes(cat.id));
  write(`docs/public/postman/${cat.id}.postman_collection.json`, buildPostman(cat, ops));
}
// API reference: the full spec is compiled into the gateway, which serves each
// signed-in partner a copy trimmed to the operations they're approved for
// (GET /portal/openapi.json). Nothing is published as a static docs file.
const fullSpec = buildSpec(manifest.operations, {
  title: manifest.title,
  description: manifest.description,
});
write(
  "modules/generated/spec.ts",
  `// AUTO-GENERATED by scripts/generate-api.mjs. Do not edit.\nexport const FULL_SPEC: any = ${JSON.stringify(fullSpec, null, 2)};\n`,
);
write("modules/generated/catalog.ts", buildCatalog());
write("modules/generated/docs.ts", buildDocs());
const diff = buildDiff();
if (diff) write("docs/pages/validation/schema-changes.mdx", diff);
console.log("Done.");
