/**
 * Per-partner API reference.
 *
 * Takes the full XSD-generated spec and returns a copy containing only the
 * operations a partner is approved for, with schemas they don't use removed.
 * Gateway routing details (x-zuplo-route) are never sent to the portal.
 */
import { FULL_SPEC } from "./generated/spec";

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"];

export function specFor(
  operations: string[],
  opts: { serverUrl: string; loanType?: string; title?: string; description?: string },
) {
  const allowed = new Set(operations);
  const spec = JSON.parse(JSON.stringify(FULL_SPEC));

  for (const [path, item] of Object.entries<any>(spec.paths)) {
    for (const m of METHODS) {
      const op = item[m];
      if (!op) continue;
      if (!allowed.has(op.operationId)) delete item[m];
      else delete op["x-zuplo-route"];
    }
    if (!METHODS.some((m) => item[m])) delete spec.paths[path];
  }

  pruneSchemas(spec);

  const usedTags = new Set(
    Object.values<any>(spec.paths).flatMap((item) => METHODS.flatMap((m) => item[m]?.tags ?? [])),
  );
  spec.tags = (spec.tags ?? []).filter((t: any) => usedTags.has(t.name));
  spec.servers = [{ url: opts.serverUrl, description: "MeridianLink sandbox gateway" }];
  if (opts.title) spec.info.title = opts.title;
  if (opts.description) spec.info.description = opts.description;

  // Examples use an application ID for the partner's own loan type.
  let text = JSON.stringify(spec);
  if (opts.loanType && opts.loanType !== "VL") text = text.replaceAll("APP-VL-", `APP-${opts.loanType}-`);
  return JSON.parse(text);
}

function pruneSchemas(spec: any) {
  const all = spec.components?.schemas ?? {};
  const keep = new Set<string>();
  const visit = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(visit);
    if (typeof v.$ref === "string" && v.$ref.startsWith("#/components/schemas/")) {
      const name = v.$ref.slice("#/components/schemas/".length);
      if (!keep.has(name)) {
        keep.add(name);
        visit(all[name]);
      }
    }
    Object.values(v).forEach(visit);
  };
  visit(spec.paths);
  for (const name of Object.keys(all)) if (!keep.has(name)) delete all[name];
}
