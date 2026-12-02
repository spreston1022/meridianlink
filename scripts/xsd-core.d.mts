// Types for scripts/xsd-core.mjs (used by the portal's Schema publishing page).
export interface SchemaCheck { status: "pass" | "warn" | "fail"; title: string; detail: string }
export interface SchemaChange { kind: "Added" | "Changed" | "Deprecated" | "Removed"; path: string; detail: string; breaking: boolean }
export interface SchemaReport { ok: boolean; checks: SchemaCheck[]; diff: SchemaChange[]; version: string | null; currentVersion?: string }
export function checkSchema(input: {
  xsdText: string;
  currentXsdText?: string;
  manifest: any;
  samples: Record<string, string>;
  newOperations?: NewOperation[];
}): SchemaReport;
export interface NewOperation {
  operationId: string;
  method: string;
  path: string;
  summary: string;
  tag: string;
  categories: string[];
  request?: { element: string; sample: string };
  response: { element: string; sample: string; status?: number };
}
export interface ParsedXsd { version?: string; namespace?: string; elements: Record<string, unknown> }
export function parseXsd(xml: string): ParsedXsd;
export function skeletonXml(xsd: ParsedXsd, rootName: string): string;
export function unusedRoots(xsd: ParsedXsd, manifest: any): string[];
