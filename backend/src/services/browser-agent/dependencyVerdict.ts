// ============================================
// dependencyVerdict.ts — Evidence-key graph for cross-claim upgrades
// ============================================
// Upgrades untestable -> larp only when:
// - the claim has local negative evidence,
// - and its required resource keys overlap with blocked keys from other
//   claims that already concluded negative proof.

import { ClaimLane } from '../../types/claim';
import { classifyClaimDataDependency, IngressKindHint } from './dataDependency';
import { VLog } from './logger';
import { ClaimReasonCode, ClaimVerdict, EvidenceArtifact, ExtractedClaim } from './types';

export interface ClaimDependencyContext {
  index: number;
  claim: ExtractedClaim;
  claimTypes: ClaimLane[];
  result: ClaimVerdict;
  reasonCode: ClaimReasonCode;
  evidence: EvidenceArtifact[];
}

interface ClaimResourceProfile {
  requiredKeys: Set<string>;
  blockedKeys: Set<string>;
  hasLocalNegative: boolean;
  hasStrongPositive: boolean;
  ingressKindHints: IngressKindHint[];
  requiresIngressProof: boolean;
}

const DOC_PATH_HINT = /skill\.md|skills?\.md|docs?|manual|reference|openapi|swagger/i;
const REALTIME_HINT = /websocket|eventsource|sse|stream|live|feed|subscribe|poll|disconnected/i;
const URL_HINT = /https?:\/\/[^\s"'`<>]+/gi;
const PATH_HINT = /\/[a-z0-9][a-z0-9/_-]*/gi;

function normalizePath(pathname: string): string {
  const parts = pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      const lower = segment.toLowerCase();
      if (/^[0-9]+$/.test(lower)) return ':id';
      if (lower.length >= 8 && /^[a-f0-9-]+$/.test(lower)) return ':id';
      return lower;
    });
  return '/' + parts.join('/');
}

function expandPathAncestors(pathname: string): string[] {
  const normalized = normalizePath(pathname);
  const segments = normalized.split('/').filter(Boolean);
  const keys: string[] = [];
  for (let i = segments.length; i >= 1; i--) {
    keys.push(`path:/${segments.slice(0, i).join('/')}`);
  }
  return [...new Set(keys)];
}

function extractPathsFromText(text: string): string[] {
  const found: string[] = [];
  const urls = text.match(URL_HINT) ?? [];
  for (const raw of urls) {
    try {
      const pathname = new URL(raw).pathname || '/';
      found.push(pathname);
    } catch {
      /* ignore malformed */
    }
  }

  const rawPaths = text.match(PATH_HINT) ?? [];
  found.push(...rawPaths);
  return [...new Set(found)];
}

function extractResourceKeysFromArtifact(evidence: EvidenceArtifact): Set<string> {
  const keys = new Set<string>();
  const text = `${evidence.location} ${evidence.payload} ${evidence.claim_fragment}`.toLowerCase();

  for (const path of extractPathsFromText(text)) {
    for (const key of expandPathAncestors(path)) {
      keys.add(key);
    }
  }

  if (DOC_PATH_HINT.test(text)) keys.add('doc:entrypoint');
  if (REALTIME_HINT.test(text)) keys.add('transport:realtime');
  if (/no repositories yet|no commits yet|empty state/i.test(text)) keys.add('dataset:repo-empty');

  return keys;
}

function isNegativeEvidence(evidence: EvidenceArtifact): boolean {
  return evidence.type === 'negative' && (evidence.strength === 'medium' || evidence.strength === 'strong');
}

function isStrongPositiveEvidence(evidence: EvidenceArtifact): boolean {
  return (
    evidence.type !== 'negative' &&
    evidence.strength === 'strong' &&
    (evidence.stage === 'execution_succeeded' || evidence.stage === 'real_output_observed')
  );
}

function buildProfile(ctx: ClaimDependencyContext): ClaimResourceProfile {
  const dataDependency = classifyClaimDataDependency(ctx.claim, ctx.claimTypes);
  const requiredKeys = new Set<string>();
  const blockedKeys = new Set<string>();
  let hasLocalNegative = false;
  let hasStrongPositive = false;

  for (const evidence of ctx.evidence) {
    const keys = extractResourceKeysFromArtifact(evidence);
    keys.forEach((k) => requiredKeys.add(k));

    if (isNegativeEvidence(evidence)) {
      hasLocalNegative = true;
      keys.forEach((k) => blockedKeys.add(k));
    }

    if (isStrongPositiveEvidence(evidence)) {
      hasStrongPositive = true;
    }
  }

  // Lane markers from runtime classification (not claim text keywords).
  if (ctx.claimTypes.includes('api')) requiredKeys.add('path:/api');
  if (ctx.claimTypes.includes('realtime')) requiredKeys.add('transport:realtime');

  return {
    requiredKeys,
    blockedKeys,
    hasLocalNegative,
    hasStrongPositive,
    ingressKindHints: dataDependency.ingressKindHints,
    requiresIngressProof: dataDependency.datasetDependency === 'required',
  };
}

function hasEligibleUntestableReason(reasonCode: ClaimReasonCode): boolean {
  return reasonCode === 'INSUFFICIENT_EVIDENCE' || reasonCode === 'MISSING_PRECONDITION';
}

function isHighConfidenceIngressKey(key: string, ingressHints: IngressKindHint[]): boolean {
  const expectsApi = ingressHints.includes('api_write');
  const expectsRealtime = ingressHints.includes('realtime_source');
  const expectsUiCreate = ingressHints.includes('ui_create');

  if (expectsApi && key.startsWith('path:/api')) return true;
  if (expectsRealtime && (key === 'transport:realtime' || key.startsWith('path:/live') || key.startsWith('path:/feed')))
    return true;
  if (expectsUiCreate && (key.startsWith('path:/new') || key.includes('/create') || key.includes('/repo/new'))) {
    return true;
  }
  return false;
}

function summarizeKeySet(keys: string[]): string {
  if (keys.length === 0) return 'none';
  return keys.slice(0, 6).join(', ');
}

export function applyDependencyAwareVerdicts(
  contexts: ClaimDependencyContext[],
  vlog?: VLog,
): ClaimDependencyContext[] {
  if (contexts.length === 0) return contexts;

  const profiles = contexts.map((ctx) => buildProfile(ctx));
  const blockedKeyOwners = new Map<string, Set<number>>();

  // Build graph from claims that already concluded negative proof.
  for (let i = 0; i < contexts.length; i++) {
    const ctx = contexts[i];
    if (ctx.result.status !== 'larp' || ctx.reasonCode !== 'NEGATIVE_PROOF') continue;

    for (const key of profiles[i].blockedKeys) {
      if (!blockedKeyOwners.has(key)) blockedKeyOwners.set(key, new Set<number>());
      blockedKeyOwners.get(key)!.add(i);
    }
  }

  if (vlog) {
    const blockedKeys = [...blockedKeyOwners.keys()];
    if (blockedKeys.length > 0) {
      vlog.log(`[DEPENDENCY_VERDICT] graph blocked keys: ${summarizeKeySet(blockedKeys)}`);
    }
  }

  return contexts.map((ctx, i) => {
    if (ctx.result.status !== 'untestable') return ctx;
    if (!hasEligibleUntestableReason(ctx.reasonCode)) return ctx;

    const profile = profiles[i];
    if (!profile.requiresIngressProof) return ctx;
    if (!profile.hasLocalNegative || profile.hasStrongPositive) return ctx;

    const matchedKeys: string[] = [];
    for (const key of profile.requiredKeys) {
      const owners = blockedKeyOwners.get(key);
      if (!owners) continue;
      // Require dependency from another claim (not self).
      if ([...owners].some((owner) => owner !== i)) {
        matchedKeys.push(key);
      }
    }

    const highConfidenceMatches = matchedKeys.filter((key) =>
      isHighConfidenceIngressKey(key, profile.ingressKindHints),
    );
    const localMatchedHighConfidence = highConfidenceMatches.filter((key) => profile.blockedKeys.has(key));

    if (highConfidenceMatches.length === 0 || localMatchedHighConfidence.length === 0) {
      return ctx;
    }

    const upgradedEvidence =
      `${ctx.result.evidence} | Dependency graph matched blocked keys: ` +
      `${summarizeKeySet(localMatchedHighConfidence)}. Shared negative proof indicates required resources are broken.`;

    if (vlog) {
      vlog.log(
        `[DEPENDENCY_VERDICT] C${ctx.index + 1} upgraded untestable -> larp ` +
          `(keys=${summarizeKeySet(localMatchedHighConfidence)})`,
      );
    }

    return {
      ...ctx,
      reasonCode: 'NEGATIVE_PROOF',
      result: {
        ...ctx.result,
        status: 'larp',
        evidence: upgradedEvidence,
        reasonCode: 'NEGATIVE_PROOF',
        confidence: Math.max(ctx.result.confidence ?? 0, 0.78),
      },
    };
  });
}
