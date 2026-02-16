import type { ClaimInstruction } from "../api/types";

const BROWSER_AGENT_PREFILL_KEY = "browser-agent-prefill";

export interface BrowserAgentPrefill {
  url: string;
  claims: ClaimInstruction[];
}

const isClaimInstruction = (value: unknown): value is ClaimInstruction => {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<ClaimInstruction>;
  return typeof candidate.claim === "string" && typeof candidate.verify === "string";
};

const isBrowserAgentPrefill = (value: unknown): value is BrowserAgentPrefill => {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<BrowserAgentPrefill>;
  return (
    typeof candidate.url === "string" && Array.isArray(candidate.claims) && candidate.claims.every(isClaimInstruction)
  );
};

export const saveBrowserAgentPrefill = (prefill: BrowserAgentPrefill): void => {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(BROWSER_AGENT_PREFILL_KEY, JSON.stringify(prefill));
};

export const consumeBrowserAgentPrefill = (): BrowserAgentPrefill | null => {
  if (typeof window === "undefined") return null;

  const raw = window.sessionStorage.getItem(BROWSER_AGENT_PREFILL_KEY);
  if (!raw) return null;

  window.sessionStorage.removeItem(BROWSER_AGENT_PREFILL_KEY);

  try {
    const parsed = JSON.parse(raw);
    if (isBrowserAgentPrefill(parsed)) return parsed;
    return null;
  } catch {
    return null;
  }
};
