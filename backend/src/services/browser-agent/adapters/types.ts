import { ExtractedClaim, PreflightReport } from '../types';

export interface DeterministicProbe {
  kind: 'http';
  url: string;
  method: 'GET' | 'HEAD';
  note: string;
}

export interface ClaimAdapter {
  id: string;
  confidence: number;
  matches(url: URL, preflight: PreflightReport): boolean;
  claimHints(claim: ExtractedClaim): string[];
  deterministicProbes(baseUrl: string, claim: ExtractedClaim): DeterministicProbe[];
}
