import { ClaimAdapter } from './types';

// Matches claims about repositories, commits, PRs, changelogs, etc.
const REPO_HINT = /\b(repo|repository|commit|commits|diff|pull request|pr|changelog)\b/i;

export const gitStyleAdapter: ClaimAdapter = {
  id: 'git-style',
  confidence: 0.8,

  matchesClaim(claim) {
    return REPO_HINT.test(`${claim.claim} ${claim.passCondition}`);
  },

  claimHints(claim) {
    if (!REPO_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return ['Use repository/activity routes and verify commit/diff artifacts with direct endpoint probes.'];
  },

  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/commits`, note: 'Commit history route' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api/commits`, note: 'Commit API route' },
    ];
  },

  investigatorDirective() {
    return null;
  },

  requiredProofArtifacts() {
    return null;
  },
};
