/**
 * Header control: role badge for partners, "view as partner" for MeridianLink staff.
 *
 * Staff can preview the portal as any approved partner: the APIs, docs, loan
 * types and competitor flag MeridianLink approved for that partner. Sample
 * personas are kept for an empty registry.
 */
import { useEffect, useState } from "react";
import { findPersona, Membership, Persona, PERSONAS, partnerStore, usePartner, usePortalApi } from "./partner-context";

const personaFor = (m: Membership): Persona => ({
  id: `req:${m.id}`,
  label: `${m.partnerName} · ${m.lenderId ?? m.categoryName}`,
  partnerName: m.partnerName,
  categories: [m.category],
  loanTypes: m.loanTypes,
  competitor: m.competitor,
  operations: m.entitledOperations,
  docs: m.docs,
  lenderId: m.lenderId ?? undefined,
});

export function PreviewAs() {
  const { me, previewId, effective } = usePartner();
  const api = usePortalApi();
  const isStaff = !!me?.identity.isAdmin;
  const [approved, setApproved] = useState<Membership[]>([]);

  const loadApproved = () =>
    api<{ requests: Membership[] }>("/portal/access-requests")
      .then((r) => setApproved(r.requests.filter((m) => m.status === "approved")))
      .catch(() => undefined);

  useEffect(() => {
    if (!isStaff) return;
    void loadApproved();
    // Refresh after approvals change (fired by the Approvals page).
    const onChange = () => void loadApproved();
    window.addEventListener("ml-approvals-changed", onChange);
    return () => window.removeEventListener("ml-approvals-changed", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff]);

  if (!me) return null;

  if (!isStaff) {
    return effective.partnerName ? (
      <span className="hidden md:inline text-xs text-muted-foreground">
        {effective.partnerName} · {effective.categories.length ? effective.categories.join(", ") : "pending approval"}
      </span>
    ) : null;
  }

  const realIds = new Set(approved.map((m) => `req:${m.id}`));
  const current = previewId?.startsWith("req:") && !realIds.has(previewId) ? findPersona(previewId) : null;

  const choose = (value: string) => {
    if (!value) return partnerStore.setPreview(null);
    const m = approved.find((a) => `req:${a.id}` === value);
    // Use the partner's current approvals, so the preview always matches what they can see and call.
    if (m) partnerStore.previewRequest(personaFor(m));
    else partnerStore.setPreview(value);
  };

  return (
    <label className="hidden md:flex items-center gap-2 text-xs">
      <span className={previewId ? "font-semibold text-amber-600" : "text-muted-foreground"}>
        {previewId ? "Previewing as" : "MeridianLink staff · view as"}
      </span>
      <select
        id="preview-as"
        className="max-w-72 rounded-md border bg-background px-2 py-1 text-xs"
        value={previewId ?? ""}
        onChange={(e) => choose(e.target.value)}
        onFocus={() => void loadApproved()}
        onMouseDown={() => void loadApproved()}
      >
        <option value="">MeridianLink admin (everything)</option>
        {approved.length > 0 && (
          <optgroup label="Approved partners">
            {approved.map((m) => (
              <option key={m.id} value={`req:${m.id}`}>
                {personaFor(m).label}
              </option>
            ))}
          </optgroup>
        )}
        {current && (
          <optgroup label="Unsaved request preview">
            <option value={previewId!}>{current.label}</option>
          </optgroup>
        )}
        <optgroup label="Sample personas">
          {PERSONAS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}
