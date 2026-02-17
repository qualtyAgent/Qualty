// ============================================
// retryPolicy.ts — Deterministic retry admissibility checks
// ============================================

export function isExecutableJudgeFeedback(feedback: string): boolean {
  return /\b(click|type|enter|submit|call|request|open|navigate|wait|probe|observe|trigger)\b/i.test(feedback);
}

export function hasExpectedEvidenceDelta(feedback: string): boolean {
  return /\b(evidence|response|output|artifact|api|payload|status|result|toast|url)\b/i.test(feedback);
}
