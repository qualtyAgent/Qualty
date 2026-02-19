// ============================================
// learnings.ts — Pure utility functions for the learning system
// ============================================
// DB storage is handled by LearningsRepository (infrastructure layer).
// This file only contains the pure keyword-matching function with no I/O.

import { Learning } from './types';

// Find the most relevant learnings for a given claim.
// Uses keyword overlap weighted by the learning's quality score.
export const findRelevantLearnings = (claim: string, learnings: Learning[], topK = 5): Learning[] => {
  if (learnings.length === 0) return [];

  // Split claim into lowercase words for matching
  const claimWords = claim
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2);

  // Score each learning by keyword overlap * quality score
  const scored = learnings.map((l) => {
    const overlap = l.claim_keywords.filter((kw) =>
      claimWords.some((w) => w.includes(kw.toLowerCase()) || kw.toLowerCase().includes(w)),
    ).length;
    return { learning: l, relevance: overlap * l.score };
  });

  // Sort by relevance descending, take top K
  return scored
    .filter((s) => s.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, topK)
    .map((s) => s.learning);
};
