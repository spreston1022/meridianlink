import type { ReactNode } from "react";
import { OP_LABELS, partnerOps, usePartner } from "./partner-context";

/** Small shared presentational helpers for the custom portal pages. */

export const Pill = ({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "green" | "amber" | "red" | "blue";
  children: ReactNode;
}) => {
  const tones: Record<string, string> = {
    neutral: "bg-muted text-muted-foreground",
    green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    amber: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    red: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
    blue: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
};

export const statusTone = (s: string) =>
  s === "approved" ? "green" : s === "pending" || s === "requested" ? "amber" : s === "rejected" || s === "revoked" || s === "denied" ? "red" : "neutral";

export const Panel = ({ title, children, right }: { title?: ReactNode; children: ReactNode; right?: ReactNode }) => (
  <section className="rounded-lg border bg-card p-5 shadow-sm">
    {(title || right) && (
      <div className="mb-3 flex items-center justify-between gap-3">
        {title && <h3 className="text-base font-semibold">{title}</h3>}
        {right}
      </div>
    )}
    {children}
  </section>
);

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1 text-sm">
    <span className="font-medium">{label}</span>
    {children}
    {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
  </label>
);

export const inputCls =
  "rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40";

export const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "-";

// Partner-facing APIs come from the gateway; see partner-context.tsx.
export { OP_LABELS, categoryOps, partnerOps } from "./partner-context";

export const OpPicker = ({
  value,
  onChange,
  highlight = [],
  highlightLabel,
  disabled,
}: {
  value: string[];
  onChange: (ops: string[]) => void;
  highlight?: string[];
  highlightLabel?: string;
  disabled?: boolean;
}) => {
  usePartner(); // re-render when the API list loads
  return (
  <div className="flex flex-wrap gap-2">
    {partnerOps().map((o) => (
      <label key={o} className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${value.includes(o) ? "border-primary" : ""}`}>
        <input
          type="checkbox"
          disabled={disabled}
          checked={value.includes(o)}
          onChange={(e) => onChange(e.target.checked ? [...value, o] : value.filter((x) => x !== o))}
        />
        {OP_LABELS[o]}
        {highlight.includes(o) && highlightLabel && <span className="text-muted-foreground">· {highlightLabel}</span>}
      </label>
    ))}
  </div>
  );
};
