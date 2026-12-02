// Types for scripts/xsd-core.mjs (used by the portal's Schema publishing page).
export interface SchemaCheck { status: "pass" | "warn" | "fail"; title: string; detail: string }
export interface SchemaChange { kind: "Added" | "Changed" | "Deprecated" | "Removed"; path: string; detail: string; breaking: boolean }
export interface SchemaReport { ok: boolean; checks: SchemaCheck[]; diff: SchemaChange[]; version: string | null; currentVersion?: string }
export function checkSchema(input: {
  xsdText: string;
  currentXsdText?: string;
  manifest: any;
  samples: Record<string, string>;
}): SchemaReport;
