/**
 * XSD logic shared by the generator (scripts/generate-api.mjs) and the
 * staff "Schema publishing" page in the portal, so both run exactly the same
 * checks. Pure functions only: no file system, no network.
 */
import { XMLParser } from "fast-xml-parser";

const ARRAY_TAGS = new Set(["element", "attribute", "enumeration", "complexType", "simpleType", "sequence", "choice", "all"]);

const xsdParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => ARRAY_TAGS.has(name),
});

const sampleParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
});

export const text = (v) => (v == null ? undefined : typeof v === "object" ? v["#text"] : String(v));
export const docOf = (node) => text(node?.annotation?.documentation)?.trim();
export const isDeprecated = (node) => String(node?.annotation?.appinfo?.deprecated ?? "") === "true";
export const localName = (t) => (t ?? "").split(":").pop();

/** Parse XSD text into named lookups. Throws if it isn't an XML Schema. */
export function parseXsd(xml) {
  const doc = xsdParser.parse(xml, true);
  const schema = doc.schema;
  if (!schema) throw new Error("Not an XML Schema: no <xs:schema> root element.");
  const named = (list) => Object.fromEntries((list ?? []).map((n) => [n["@_name"], n]));
  return {
    version: schema["@_version"],
    namespace: schema["@_targetNamespace"],
    simpleTypes: named(schema.simpleType),
    complexTypes: named(schema.complexType),
    elements: named(schema.element),
  };
}

/** Every element/attribute path under a root, with type, required, deprecated and enum values. */
export function flatten(xsd, rootName) {
  const out = {};
  const walk = (node, prefix, depth, ancestorsRequired) => {
    if (depth > 8 || !node) return;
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
          doc: docOf(el),
        };
        walk(el, p, depth + 1, req);
      }
    }
  };
  walk(xsd.elements[rootName], rootName, 0, true);
  return out;
}

/**
 * Differences between two schema versions. `breaking` marks changes that can
 * break existing partner integrations.
 */
export function diffXsd(prev, next) {
  const rows = [];
  const add = (kind, path, detail, breaking) => rows.push({ kind, path, detail, breaking });
  const roots = new Set([...Object.keys(next.elements), ...Object.keys(prev.elements)]);
  for (const root of [...roots].sort()) {
    if (!prev.elements[root]) {
      add("Added", root, "New root element", false);
      continue;
    }
    if (!next.elements[root]) {
      add("Removed", root, "Root element removed", true);
      continue;
    }
    const a = flatten(prev, root);
    const b = flatten(next, root);
    for (const p of Object.keys(b)) {
      if (!a[p]) {
        add("Added", p, b[p].required ? "Required, breaking for existing callers" : "Optional", b[p].required);
        continue;
      }
      if (a[p].type !== b[p].type) add("Changed", p, `Type ${a[p].type} → ${b[p].type}`, true);
      const ae = a[p].enum ?? [];
      const be = b[p].enum ?? [];
      if (ae.join(",") !== be.join(",")) {
        const added = be.filter((v) => !ae.includes(v));
        const removed = ae.filter((v) => !be.includes(v));
        add(
          "Changed",
          p,
          [added.length && `Allowed values added: ${added.join(", ")}`, removed.length && `removed: ${removed.join(", ")}`]
            .filter(Boolean)
            .join("; "),
          removed.length > 0,
        );
      }
      if (!a[p].deprecated && b[p].deprecated) add("Deprecated", p, "Marked deprecated; callers get a deprecation warning", false);
      if (a[p].required !== b[p].required) add("Changed", p, b[p].required ? "Now required" : "Now optional", b[p].required);
    }
    for (const p of Object.keys(a)) if (!b[p]) add("Removed", p, "Removed", true);
  }
  return rows;
}

function hasPath(doc, path) {
  let nodes = [doc];
  for (const s of path.split("/")) {
    nodes = nodes
      .flatMap((n) => (n && typeof n === "object" ? [n[s]] : []))
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .filter((v) => v !== undefined);
    if (!nodes.length) return false;
  }
  return true;
}

/**
 * Checks a proposed schema before it's published:
 *  - it parses and declares a version
 *  - every operation's request/response root element exists
 *  - every sample payload still has all elements the new schema requires
 *  - what changed against the current schema, and whether it's breaking
 */
export function checkSchema({ xsdText, currentXsdText, manifest, samples }) {
  const checks = [];
  const add = (status, title, detail) => checks.push({ status, title, detail });
  let next;
  try {
    next = parseXsd(xsdText);
    add("pass", "Valid XML Schema", `Declares ${Object.keys(next.elements).length} root elements.`);
  } catch (e) {
    add("fail", "Valid XML Schema", `Couldn't read the file as an XML Schema: ${String(e.message ?? e)}`);
    return { ok: false, checks, diff: [], version: null };
  }
  const current = currentXsdText ? parseXsd(currentXsdText) : null;

  if (!next.version) add("fail", "Schema version", 'Add a version="…" attribute to <xs:schema>.');
  else if (current && next.version === current.version)
    add("warn", "Schema version", `Still v${next.version}. Bump it so partners can tell versions apart.`);
  else add("pass", "Schema version", current ? `v${current.version} → v${next.version}` : `v${next.version}`);

  for (const op of manifest.operations) {
    const missingRoots = [op.request?.element, op.response?.element].filter((r) => r && !next.elements[r]);
    if (missingRoots.length) {
      add("fail", `${op.operationId}: elements exist`, `Missing root element(s): ${missingRoots.join(", ")}`);
      continue;
    }
    for (const side of ["request", "response"]) {
      const spec = op[side];
      if (!spec?.sample || samples[spec.sample] == null) continue;
      let doc;
      try {
        doc = sampleParser.parse(samples[spec.sample]);
      } catch {
        add("fail", `${op.operationId}: ${side} sample`, `${spec.sample} isn't valid XML.`);
        continue;
      }
      const missing = Object.entries(flatten(next, spec.element))
        .filter(([p, d]) => d.required && !p.includes("/@") && !hasPath(doc, p))
        .map(([p]) => p);
      if (missing.length)
        add("fail", `${op.operationId}: ${side} sample`, `Sample is missing newly required element(s): ${missing.join(", ")}. Update ${spec.sample}.`);
      else add("pass", `${op.operationId}: ${side} sample`, `${spec.sample} matches the new schema.`);
    }
  }

  const diff = current ? diffXsd(current, next) : [];
  const breaking = diff.filter((d) => d.breaking);
  if (!current) add("warn", "Compared with current schema", "No current schema to compare with.");
  else if (!diff.length) add("warn", "Changes", "No differences from the current schema.");
  else if (breaking.length)
    add("warn", "Breaking changes", `${breaking.length} change(s) can break existing integrations. Tell affected partners before publishing.`);
  else add("pass", "Breaking changes", `None. ${diff.length} non-breaking change(s).`);

  return { ok: !checks.some((c) => c.status === "fail"), checks, diff, version: next.version, currentVersion: current?.version };
}
