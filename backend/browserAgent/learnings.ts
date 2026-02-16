// ============================================
// learnings.ts — Persistent learning system
// ============================================
// Persists and retrieves strategies from past investigations.
// Learnings are saved only on strong evidence with proof sketches,
// scored with decay on failure, and pruned when score drops too low.

// Node.js file system for reading/writing the learnings JSON file
import fs from 'fs';
import path from 'path';

// Config constants
import { MAX_LEARNINGS, LEARNINGS_FILE } from './config';

// Learning type definition
import { Learning } from './types';

// Load all learnings from the JSON file. Returns empty array if file doesn't exist.
export function loadLearnings(): Learning[] {
  try {
    if (fs.existsSync(LEARNINGS_FILE)) {
      const raw = fs.readFileSync(LEARNINGS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // Corrupted file — start fresh
  }
  return [];
}

// Save a new learning to the file. Enforces MAX_LEARNINGS cap.
export function saveLearning(learning: Learning): void {
  const learnings = loadLearnings();

  // Check if we're at capacity — remove lowest-scored entry
  if (learnings.length >= MAX_LEARNINGS) {
    let minIdx = 0;
    for (let i = 1; i < learnings.length; i++) {
      if (learnings[i].score < learnings[minIdx].score) minIdx = i;
    }
    learnings.splice(minIdx, 1);
  }

  learnings.push(learning);

  // Write to file
  const logsDir = path.dirname(LEARNINGS_FILE);
  if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(LEARNINGS_FILE, JSON.stringify(learnings, null, 2));
}

// Find the most relevant learnings for a given claim.
// Uses keyword overlap weighted by the learning's quality score.
export function findRelevantLearnings(claim: string, learnings: Learning[], topK = 5): Learning[] {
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
}

// Update a learning's score after it was used in a verification.
// success=true → boost score. success=false → decay score. Prune if too low.
export function updateLearningScore(id: string, success: boolean): void {
  const learnings = loadLearnings();
  const learning = learnings.find((l) => l.id === id);
  if (!learning) return;

  learning.times_used++;
  if (success) {
    learning.score += 0.2;
    learning.times_succeeded++;
  } else {
    learning.score -= 0.3;
  }

  // Prune learnings with score below threshold
  const filtered = learnings.filter((l) => l.score >= 0.2);

  const logsDir = path.dirname(LEARNINGS_FILE);
  if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(LEARNINGS_FILE, JSON.stringify(filtered, null, 2));
}

// Generate a random hex ID for learnings
export function randomId(): string {
  return Math.random().toString(16).slice(2, 10);
}
