/**
 * Onboarding readiness (R1): NDA, company and business case, training.
 * Completed once on the Onboarding page and reused for every sandbox lender
 * request. Kept in this browser for the POC; in production this would be a
 * partner-company record on the gateway.
 */
import { isTrainingComplete } from "./TrainingComplete";

export type PartnerProfile = {
  nda: boolean;
  signer: string;
  partnerName: string;
  businessCase: string;
};

const KEY = "ml-partner-profile";
const LEGACY_DRAFT = "ml-onboarding-draft";

export const emptyProfile = (): PartnerProfile => ({ nda: false, signer: "", partnerName: "", businessCase: "" });

export function readProfile(): PartnerProfile {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved) return { ...emptyProfile(), ...saved };
    // Carry over a draft from the old single-page onboarding form.
    const old = JSON.parse(localStorage.getItem(LEGACY_DRAFT) ?? "null");
    if (old) return { nda: !!old.nda, signer: old.signer ?? "", partnerName: old.form?.partnerName ?? "", businessCase: old.form?.businessCase ?? "" };
  } catch {
    /* storage unavailable */
  }
  return emptyProfile();
}

export function saveProfile(p: PartnerProfile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}

export const profileDone = (p: PartnerProfile) =>
  p.nda && p.signer.trim().length > 0 && p.partnerName.trim().length > 0 && p.businessCase.trim().length > 0;

/** Ready to request sandbox lenders: onboarding complete, or already has a request on file. */
export const isOnboarded = (p: PartnerProfile, hasRequests: boolean) => hasRequests || (profileDone(p) && isTrainingComplete());
