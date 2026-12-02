/**
 * XSD-driven request validation (R5).
 *
 * Rules are generated from the XSD (modules/generated/catalog.ts), so when
 * MeridianLink publishes a new schema, validation updates with it.
 *   - malformed XML / wrong root element   -> 400
 *   - missing required elements            -> 400 with the list of missing paths
 *   - deprecated elements                  -> allowed, X-ML-Deprecation-Warning header
 *   - schema version mismatch              -> allowed, X-ML-Version-Mismatch header
 */
import { HttpProblems, ZuploContext, ZuploRequest } from "@zuplo/runtime";
import { OPERATIONS, SCHEMA_VERSION } from "./generated/catalog";
import { parseXml, XmlError, XmlNode } from "./xml";
import { callNote } from "./audit";

function hasPath(doc: any, path: string): boolean {
  const segs = path.split("/");
  let nodes: any[] = [doc];
  for (const s of segs) {
    nodes = nodes
      .flatMap((n) => (n && typeof n === "object" ? [n[s]] : []))
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .filter((v) => v !== undefined);
    if (!nodes.length) return false;
  }
  return true;
}

export default async function xsdValidation(
  request: ZuploRequest,
  context: ZuploContext,
) {
  const opId = context.route.raw()?.operationId;
  const rule = OPERATIONS[opId]?.request;
  if (!rule) return request;

  const body = await request.clone().text();
  let doc: XmlNode;
  try {
    doc = parseXml(body);
  } catch (err) {
    const e = err as XmlError;
    callNote(context, "invalid", `Malformed XML: ${e.message} (line ${e.line ?? "?"})`);
    return HttpProblems.badRequest(request, context, {
      title: "Malformed XML",
      detail: `${e.message} (line ${e.line ?? "?"})`,
    });
  }

  if (!doc[rule.root]) {
    callNote(context, "invalid", `Expected <${rule.root}> as the root element.`);
    return HttpProblems.badRequest(request, context, {
      title: "Unexpected root element",
      detail: `Expected <${rule.root}> per consumer-api.xsd v${SCHEMA_VERSION}.`,
    });
  }

  const missing = rule.requiredElements.filter((p) => !hasPath(doc, p));
  if (missing.length) {
    callNote(context, "invalid", `Missing required element(s): ${missing.join(", ")}`);
    return HttpProblems.badRequest(request, context, {
      title: "Request does not conform to XSD",
      detail: `Missing required element(s): ${missing.join(", ")}`,
      missing,
      schemaVersion: SCHEMA_VERSION,
    });
  }

  const warnings: Record<string, string> = {};
  const deprecated = rule.deprecatedElements.filter((p) => hasPath(doc, p));
  if (deprecated.length) {
    warnings["X-ML-Deprecation-Warning"] = deprecated.join(", ");
    context.log.warn({ event: "ml.schema.deprecated_field", partnerId: request.user?.sub, fields: deprecated });
  }
  const sent =
    request.headers.get("x-ml-schema-version") ?? (doc[rule.root] as XmlNode | undefined)?.["@_SchemaVersion"] as string | undefined;
  if (sent && sent !== SCHEMA_VERSION) {
    warnings["X-ML-Version-Mismatch"] = `sent=${sent}; current=${SCHEMA_VERSION}`;
    context.log.warn({ event: "ml.schema.version_mismatch", partnerId: request.user?.sub, sent });
  }
  for (const [h, v] of Object.entries(warnings)) callNote(context, "warning", `${h}: ${v}`);
  if (!Object.keys(warnings).length) callNote(context, "ok", `Request body matches consumer-api.xsd v${SCHEMA_VERSION}`);
  context.custom.schemaWarnings = warnings;
  return request;
}
