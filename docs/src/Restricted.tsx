/**
 * <Restricted> limits CONTENT, not just APIs (R7).
 *
 * Use inside any MDX page to show a section only to partners whose approved
 * entitlements match, e.g.:
 *
 *   <Restricted loanTypes={["VL"]}>Vehicle-loan-only guidance...</Restricted>
 *   <Restricted categories={["real-estate-settlement"]}>...</Restricted>
 *   <Restricted hideFromCompetitors>Roadmap details...</Restricted>
 *
 * MeridianLink staff see everything, with a label showing who else can.
 */
import type { ReactNode } from "react";
import { getEffective, usePartner } from "./partner-context";

export function Restricted({
  loanTypes,
  categories,
  hideFromCompetitors,
  children,
}: {
  loanTypes?: string[];
  categories?: string[];
  hideFromCompetitors?: boolean;
  children: ReactNode;
}) {
  usePartner(); // re-render when entitlements change
  const e = getEffective();

  const rules = [
    loanTypes && `loan types: ${loanTypes.join(", ")}`,
    categories && `categories: ${categories.join(", ")}`,
    hideFromCompetitors && "hidden from competitors",
  ].filter(Boolean);

  if (e.isAdmin) {
    return (
      <div className="my-4 rounded-md border border-dashed border-sky-400/60 p-4">
        <div className="mb-2 text-xs font-medium uppercase tracking-wide text-sky-600 dark:text-sky-400">
          Restricted content · visible to {rules.join(" · ")}
        </div>
        {children}
      </div>
    );
  }

  const ok =
    (!loanTypes || loanTypes.some((lt) => e.loanTypes.includes(lt))) &&
    (!categories || categories.some((c) => e.categories.includes(c))) &&
    (!hideFromCompetitors || (!e.competitor && e.categories.length > 0));

  return ok ? <>{children}</> : null;
}
