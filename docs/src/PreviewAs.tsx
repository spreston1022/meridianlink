/** Header control: role badge for partners, "preview as partner" for MeridianLink staff. */
import { findPersona, PERSONAS, partnerStore, usePartner } from "./partner-context";

export function PreviewAs() {
  const { me, previewId, effective } = usePartner();
  if (!me) return null;

  if (!me.identity.isAdmin) {
    return effective.partnerName ? (
      <span className="hidden md:inline text-xs text-muted-foreground">
        {effective.partnerName} · {effective.categories.length ? effective.categories.join(", ") : "pending approval"}
      </span>
    ) : null;
  }

  return (
    <label className="hidden md:flex items-center gap-2 text-xs">
      <span className={previewId ? "font-semibold text-amber-600" : "text-muted-foreground"}>
        {previewId ? "Previewing as" : "MeridianLink staff · view as"}
      </span>
      <select
        className="rounded-md border bg-background px-2 py-1 text-xs"
        value={previewId ?? ""}
        onChange={(e) => partnerStore.setPreview(e.target.value || null)}
      >
        <option value="">MeridianLink admin (everything)</option>
        {previewId?.startsWith("req:") && findPersona(previewId) && (
          <option value={previewId}>{findPersona(previewId)!.label}</option>
        )}
        {PERSONAS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    </label>
  );
}
